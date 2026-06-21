// PageIndex Web Automation Agent - Background Script
// Manages the reasoning-based Planner-Navigator execution loops.

let activeRunId = null;

// Configure side panel behavior to open when extension icon is clicked
chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((error) => console.error("[PageIndex Background] Failed to set side panel behavior:", error));

// Helper: Query OpenAI or any OpenAI-compatible API
async function callLLM(apiKey, apiEndpoint, modelName, systemPrompt, userPrompt) {
  const url = apiEndpoint || 'https://api.openai.com/v1/chat/completions';
  console.log(`[PageIndex Background] Calling LLM API (${modelName}) at endpoint: ${url}`);
  console.log(`[PageIndex Background] System Prompt:\n${systemPrompt}`);
  console.log(`[PageIndex Background] User Prompt:\n${userPrompt}`);
  
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: modelName,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ],
      response_format: { type: "json_object" },
      temperature: 0.1
    })
  });
  
  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`LLM API Call failed: ${response.statusText}. Details: ${errorBody}`);
  }
  
  const data = await response.json();
  const content = data.choices[0].message.content;
  const promptTokens = data.usage?.prompt_tokens || 0;
  const completionTokens = data.usage?.completion_tokens || 0;
  
  console.log(`[PageIndex Background] LLM raw response content:\n${content}`);
  console.log(`[PageIndex Background] LLM Usage -> Prompt Tokens: ${promptTokens}, Completion Tokens: ${completionTokens}`);
  
  return {
    result: JSON.parse(content),
    tokens: promptTokens + completionTokens,
    promptTokens,
    completionTokens
  };
}

// Send progress update to popup
function sendUpdate(runId, update) {
  if (runId !== activeRunId) return; // Ignore outdated runs
  chrome.runtime.sendMessage({
    type: 'AGENT_UPDATE',
    runId: runId,
    ...update
  }).catch((err) => {
    console.log("[PageIndex Background] Update send suppressed (popup likely closed):", err.message);
  });
}

// Helper: Save active run details to local history storage
async function saveRunToHistory(runState) {
  try {
    const res = await chrome.storage.local.get('history_runs');
    let history = res.history_runs || [];
    
    // Check if run already exists in history to update it, otherwise prepend
    const existingIndex = history.findIndex(r => r.runId === runState.runId);
    if (existingIndex !== -1) {
      history[existingIndex] = runState;
    } else {
      history.unshift(runState); // newest first
    }
    
    // Limit to 15 items
    if (history.length > 15) {
      history = history.slice(0, 15);
    }
    await chrome.storage.local.set({ 'history_runs': history });
    // Notify popup that history updated
    chrome.runtime.sendMessage({ type: 'HISTORY_UPDATED' }).catch(() => {});
    console.log("[PageIndex Background] Saved conversation to local history.", runState.runId);
  } catch (err) {
    console.error("[PageIndex Background] Failed to save conversation history:", err);
  }
}

// Core Agent execution loop
async function runAgentLoop(runId, tabId, query, apiKey, apiEndpoint, modelName) {
  console.log(`[PageIndex Background] Initiating agent execution loop for runId: ${runId}`);
  console.log(`[PageIndex Background] Query: "${query}", Model: ${modelName}`);
  
  const runState = {
    runId: runId,
    query: query,
    url: "",
    timestamp: new Date().toLocaleString(),
    steps: [],
    status: 'running',
    totalTokens: 0,
    elapsedTime: 0
  };

  let step = 1;
  const maxSteps = 6;
  let totalTokens = 0;
  const startTime = Date.now();
  
  try {
    sendUpdate(runId, { status: 'starting', message: 'Starting PageIndex agent...' });

    while (step <= maxSteps) {
      if (runId !== activeRunId) {
        runState.status = 'cancelled';
        runState.totalTokens = totalTokens;
        runState.elapsedTime = Date.now() - startTime;
        await saveRunToHistory(runState);
        sendUpdate(runId, { status: 'cancelled', message: 'Agent cancelled by user.' });
        return;
      }

      sendUpdate(runId, { status: 'planning', message: `Step ${step}: Building Page tree index...` });
      
      // Step 1: Request Page Tree Structure from content script
      let response;
      try {
        console.log(`[PageIndex Background] [Step ${step}] Requesting content script to BUILD_PAGE_TREE...`);
        response = await chrome.tabs.sendMessage(tabId, { action: 'BUILD_PAGE_TREE' });
      } catch (e) {
        console.warn("[PageIndex Background] Initial communication failed. Attempting programmatic injection of content.js...", e);
        try {
          await chrome.scripting.executeScript({
            target: { tabId: tabId },
            files: ['content.js']
          });
          await new Promise(resolve => setTimeout(resolve, 500)); // wait for injection load
          console.log(`[PageIndex Background] Injection complete. Retrying BUILD_PAGE_TREE...`);
          response = await chrome.tabs.sendMessage(tabId, { action: 'BUILD_PAGE_TREE' });
        } catch (injectErr) {
          console.error("[PageIndex Background] Script dynamic injection failed:", injectErr);
          throw new Error("Unable to communicate with the page. Ensure the tab is a standard website (not chrome://, chrome-extension://, or Chrome Web Store) and try refreshing the tab.");
        }
      }

      if (!response || !response.success) {
        console.error("[PageIndex Background] Tree building returned error:", response?.error);
        throw new Error(response?.error || 'Failed to generate page tree hierarchy.');
      }

      const pageTree = response.tree;
      const currentUrl = response.url;
      runState.url = runState.url || currentUrl; // Save landing page URL
      console.log(`[PageIndex Background] [Step ${step}] Tree received. Title: "${pageTree.title}", URL: ${currentUrl}`);
      
      sendUpdate(runId, { 
        status: 'planning', 
        message: `Step ${step}: Index generated. Consulting Planner...`,
        tree: pageTree,
        url: currentUrl
      });
      
      // Step 2: Call LLM Planner
      const plannerSystem = `You are the PageIndex Web Planner. Your job is to decide which visual section of the active web page is relevant to fulfilling the user's objective: "${query}".

You are given the hierarchical tree structure of the web page. This tree contains sections, headings, and summaries of interactive elements inside them (like links, buttons, and inputs).

Here is the hierarchical page tree structure:
${JSON.stringify(pageTree)}

CRITICAL INSTRUCTIONS:
1. CHECK FOR COMPLETION: Before selecting a section, review the Active Page title and URL. If the user's objective is already accomplished (e.g. they want to go to their profile and are already on the profile page, or want to search and search results have loaded), you MUST set "is_complete" to true, "target_section_id" to null, and "next_step_description" to "Objective reached".
   - WARNING: Carefully distinguish between general pages of the same website and personal pages. For example, if the goal is "Go to my repositories" or "Go to my repositories list", being on a third-party or specific project repository page (e.g., "trycua/cua") does NOT mean the task is complete. The user wants to see their personal repositories list. Do not mark the task complete unless the URL or content shows the user's personal profile or personal repositories list.
2. Locate the exact element you need to interact with in the JSON tree.
3. Check which node contains it in its "elements" array.
4. You MUST set "target_section_id" to the ID of that exact node (starting with "sec_").
   - NEVER select an element ID (starting with "el_") as the "target_section_id". The "target_section_id" MUST strictly be a section ID (starting with "sec_") or "root".
5. If the target element is listed directly under the root node (the outermost object with id "root"), you MUST set "target_section_id" to "root". Do not select a child section ID if the element is actually outside of it.
6. Make sure to map your planned action to the correct visual section. If you want to interact with a global header/navigation/profile element, select the header/global navigation section (e.g. "sec_2" or similar) rather than local page-specific sections. Verify that the elements inside your chosen section actually support the actions you want to perform.

Your response MUST be a JSON object matching this schema:
{
  "reasoning": "Explain in 1 sentence which section is relevant, or why the task is complete.",
  "target_section_id": "The exact node ID (e.g. 'sec_2', 'root', or null if complete).",
  "next_step_description": "Describe the next high-level action to take, or 'Objective reached'.",
  "is_complete": true or false
}`;

      const plannerUser = `Objective: "${query}"\nActive Page: ${pageTree.title} (${currentUrl})\nProvide the plan.`;
      
      const plannerStartTime = Date.now();
      const plannerRes = await callLLM(apiKey, apiEndpoint, modelName, plannerSystem, plannerUser);
      const plannerLatency = Date.now() - plannerStartTime;
      
      totalTokens += plannerRes.tokens;
      const plan = plannerRes.result;
      console.log(`[PageIndex Background] [Step ${step}] Planner response object:`, plan);
      
      // Initialize step details record
      const stepRecord = {
        stepNumber: step,
        url: currentUrl,
        tree: pageTree,
        plannerReasoning: plan.reasoning,
        nextStep: plan.next_step_description,
        navigatorReasoning: "",
        actions: [],
        latency: plannerLatency
      };

      sendUpdate(runId, {
        status: 'navigating',
        message: `Step ${step}: Planner chose section "${plan.target_section_id || 'Global'}". Reasoning: ${plan.reasoning}`,
        plannerReasoning: plan.reasoning,
        nextStep: plan.next_step_description,
        latency: plannerLatency,
        tokens: totalTokens
      });

      if (plan.is_complete) {
        stepRecord.nextStep = "Objective reached";
        stepRecord.navigatorReasoning = "Objective reached";
        runState.steps.push(stepRecord);
        
        runState.status = 'success';
        runState.totalTokens = totalTokens;
        runState.elapsedTime = Date.now() - startTime;
        await saveRunToHistory(runState);

        sendUpdate(runId, {
          status: 'success',
          message: `Objective complete! Finished in ${step} steps.`,
          tokens: totalTokens,
          elapsedTime: Date.now() - startTime
        });
        return;
      }

      if (!plan.target_section_id) {
        throw new Error("Planner could not locate a relevant section to proceed. Verify your query matches the current website content.");
      }

      // Step 3: Request detailed elements of chosen section
      console.log(`[PageIndex Background] [Step ${step}] Requesting GET_SECTION_DETAILS for: ${plan.target_section_id}`);
      const sectionDetailsRes = await chrome.tabs.sendMessage(tabId, {
        action: 'GET_SECTION_DETAILS',
        sectionId: plan.target_section_id
      });

      if (!sectionDetailsRes || !sectionDetailsRes.success) {
        console.error(`[PageIndex Background] [Step ${step}] GET_SECTION_DETAILS failed:`, sectionDetailsRes?.error);
        throw new Error(sectionDetailsRes?.error || `Failed to load details for section ${plan.target_section_id}`);
      }

      let sectionElements = sectionDetailsRes.elements;
      
      // If the target section is not root, also append the root's direct elements (global portals/modals/dropdowns)
      if (plan.target_section_id !== 'root' && pageTree.elements && pageTree.elements.length > 0) {
        const existingIds = new Set(sectionElements.map(el => el.id));
        const rootElements = pageTree.elements.filter(el => !existingIds.has(el.id));
        sectionElements = [...sectionElements, ...rootElements];
      }
      
      console.log(`[PageIndex Background] [Step ${step}] Loaded details for section ${plan.target_section_id}. Elements count (including root globals): ${sectionElements.length}`);

      if (sectionElements.length === 0) {
        throw new Error(`Section ${plan.target_section_id} contains no interactive elements.`);
      }

      // Step 4: Call LLM Navigator
      const navigatorSystem = `You are the PageIndex Web Navigator. Your job is to translate a high-level step into exact interactions on the page.
The step you must achieve is: "${plan.next_step_description}"
The user's overall goal is: "${query}"

You are given the detailed list of interactable elements inside the target section of the page:
${JSON.stringify(sectionElements)}

You must decide which elements to interact with and what commands to run.
Available commands:
1. click("element_id")
2. type("element_id", "text value")
3. select("element_id", "option value")
4. wait(ms) (use this sparingly if you expect a page redirect or element to appear)

Rules:
- ONLY use element IDs that are present in the list of elements provided above. Never invent IDs.
- Limit your actions to a maximum of 3 commands at a time to allow verification of success.
- If you need to search, type in the textbox first, then click the search button.

Your response MUST be a JSON object matching this schema:
{
  "reasoning": "Explain in 1 sentence which elements you are interacting with and why.",
  "actions": [
    "type('el_2', 'search query')",
    "click('el_3')"
  ]
}`;

      const navigatorUser = `Perform the step: "${plan.next_step_description}" using the provided elements list.`;
      
      const navigatorStartTime = Date.now();
      const navigatorRes = await callLLM(apiKey, apiEndpoint, modelName, navigatorSystem, navigatorUser);
      const navigatorLatency = Date.now() - navigatorStartTime;
      
      totalTokens += navigatorRes.tokens;
      const navigation = navigatorRes.result;
      console.log(`[PageIndex Background] [Step ${step}] Navigator response object:`, navigation);

      // Record Navigator actions inside step details
      stepRecord.navigatorReasoning = navigation.reasoning;
      stepRecord.actions = navigation.actions || [];
      stepRecord.latency += navigatorLatency;
      runState.steps.push(stepRecord);

      sendUpdate(runId, {
        status: 'executing',
        message: `Step ${step}: Navigator decided actions. Reasoning: ${navigation.reasoning}`,
        navigatorReasoning: navigation.reasoning,
        actions: navigation.actions,
        latency: plannerLatency + navigatorLatency,
        tokens: totalTokens
      });

      if (!navigation.actions || navigation.actions.length === 0) {
        throw new Error("Navigator did not formulate any actions to perform.");
      }

      // Step 5: Execute actions on page DOM
      console.log(`[PageIndex Background] [Step ${step}] Sending EXECUTE_ACTIONS message to content script with actions:`, navigation.actions);
      const execRes = await chrome.tabs.sendMessage(tabId, {
        action: 'EXECUTE_ACTIONS',
        actions: navigation.actions
      });

      if (!execRes || !execRes.success) {
        console.error(`[PageIndex Background] [Step ${step}] Action executor message failed.`);
        throw new Error("Actions execution failed.");
      }

      console.log(`[PageIndex Background] [Step ${step}] Action execution results from page:`, execRes.results);
      const failedAction = execRes.results.find(r => !r.success);
      if (failedAction) {
        console.error(`[PageIndex Background] Action failed execution:`, failedAction.error);
        throw new Error(`Failed action: ${failedAction.error}`);
      }

      // Wait a moment for page mutations/transitions to settle
      await new Promise(resolve => setTimeout(resolve, 1500));

      step++;
    }

    runState.status = 'error';
    runState.totalTokens = totalTokens;
    runState.elapsedTime = Date.now() - startTime;
    await saveRunToHistory(runState);
    throw new Error("Reached maximum execution step limit without completing the objective.");
    
  } catch (err) {
    console.error("[PageIndex Background] Error in agent run loop execution:", err);
    
    // Save to history on failure
    runState.status = 'error';
    runState.totalTokens = totalTokens;
    runState.elapsedTime = Date.now() - startTime;
    await saveRunToHistory(runState);

    sendUpdate(runId, {
      status: 'error',
      message: `Error: ${err.message}`,
      tokens: totalTokens,
      elapsedTime: Date.now() - startTime
    });
  }
}

// Listen to message calls from Popup UI
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  console.log("[PageIndex Background] Received event message action: " + request.action, request);
  if (request.action === 'START_AGENT_RUN') {
    const runId = Math.random().toString(36).substring(2, 9);
    activeRunId = runId;
    console.log(`[PageIndex Background] Starting run: ${runId}`);
    
    // Trigger run asynchronously
    runAgentLoop(
      runId,
      request.tabId,
      request.query,
      request.apiKey,
      request.apiEndpoint,
      request.modelName
    );
    
    sendResponse({ success: true, runId: runId });
    return false; // Responded synchronously
  } 
  else if (request.action === 'CANCEL_AGENT_RUN') {
    console.log("[PageIndex Background] Cancel action requested by user.");
    activeRunId = null;
    sendResponse({ success: true });
    return false; // Responded synchronously
  }
  return false; // Default synchronous return
});
