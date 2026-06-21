// PageIndex Web Agent - Popup Controller

document.addEventListener('DOMContentLoaded', () => {
  console.log("[PageIndex Popup] Popup loaded and initializing UI handlers...");
  // Elements
  const settingsToggle = document.getElementById('settings-toggle');
  const settingsPane = document.getElementById('settings-pane');
  const settingsSaveBtn = document.getElementById('settings-save-btn');
  const apiKeyInput = document.getElementById('api-key');
  const apiEndpointInput = document.getElementById('api-endpoint');
  const modelNameInput = document.getElementById('model-name');
  
  const queryInput = document.getElementById('query-input');
  const runBtn = document.getElementById('run-btn');
  const stopBtn = document.getElementById('stop-btn');
  const runBtnText = runBtn.querySelector('span');
  const btnLoader = runBtn.querySelector('.btn-loader');
  
  const statusBadge = document.getElementById('status-badge');
  const statusText = document.getElementById('status-text');
  
  const tabButtons = document.querySelectorAll('.tab-btn');
  const tabPanes = document.querySelectorAll('.tab-pane');
  
  const logsList = document.getElementById('logs-list');
  const treeView = document.getElementById('tree-view');
  const treeStepSelect = document.getElementById('tree-step-select');
  const clearHistoryBtn = document.getElementById('clear-history-btn');
  const historyList = document.getElementById('history-list');
  
  const statTime = document.getElementById('stat-time');
  const statCalls = document.getElementById('stat-calls');
  const statTokens = document.getElementById('stat-tokens');
  
  let timerInterval = null;
  let startTime = 0;
  let llmCallsCount = 0;
  let loadedRun = null; // Stored historical run object
  window.activeStepTrees = {}; // Maps step numbers to indexed trees

  // Initialize and Load configuration
  chrome.storage.local.get(['apiKey', 'apiEndpoint', 'modelName'], (res) => {
    console.log("[PageIndex Popup] Loaded credentials configuration:", {
      apiKey: res.apiKey ? "PRESENT" : "MISSING",
      apiEndpoint: res.apiEndpoint || "default",
      modelName: res.modelName || "gpt-4o-mini"
    });
    if (res.apiKey) apiKeyInput.value = res.apiKey;
    if (res.apiEndpoint) apiEndpointInput.value = res.apiEndpoint;
    if (res.modelName) {
      modelNameInput.value = res.modelName;
    } else {
      modelNameInput.value = 'gpt-4o-mini';
    }
    
    // Proactively show settings if API key is missing
    if (!res.apiKey) {
      settingsPane.classList.remove('hidden');
    }
  });

  // Load and render conversation histories
  loadAndRenderHistory();

  // Toggle settings panel
  settingsToggle.addEventListener('click', () => {
    settingsPane.classList.toggle('hidden');
  });

  // Save settings
  settingsSaveBtn.addEventListener('click', () => {
    const apiKey = apiKeyInput.value.trim();
    const apiEndpoint = apiEndpointInput.value.trim();
    const modelName = modelNameInput.value.trim() || 'gpt-4o-mini';
    
    chrome.storage.local.set({ apiKey, apiEndpoint, modelName }, () => {
      console.log("[PageIndex Popup] Saved configurations:", { apiEndpoint, modelName });
      // Flash save feedback
      const originalText = settingsSaveBtn.textContent;
      settingsSaveBtn.textContent = 'Configuration Saved!';
      settingsSaveBtn.style.background = 'rgba(16, 185, 129, 0.2)';
      settingsSaveBtn.style.color = '#a7f3d0';
      
      setTimeout(() => {
        settingsSaveBtn.textContent = originalText;
        settingsSaveBtn.style.background = '';
        settingsSaveBtn.style.color = '';
        settingsPane.classList.add('hidden');
      }, 1200);
    });
  });

  tabButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      const targetTab = btn.getAttribute('data-tab');
      console.log(`[PageIndex Popup] Switching active tab to: ${targetTab}`);
      tabButtons.forEach(b => b.classList.remove('active'));
      tabPanes.forEach(p => p.classList.remove('active'));
      
      btn.classList.add('active');
      document.getElementById(targetTab).classList.add('active');
    });
  });

  // Helper: Load history data array and render items list
  function loadAndRenderHistory() {
    chrome.storage.local.get('history_runs', (res) => {
      const history = res.history_runs || [];
      console.log("[PageIndex Popup] Rendering history list. Item count:", history.length);
      
      if (history.length === 0) {
        historyList.innerHTML = '<div class="empty-state"><p>No past runs in history. Run the agent to save conversations.</p></div>';
        return;
      }
      
      historyList.innerHTML = '';
      history.forEach(run => {
        const card = document.createElement('div');
        card.className = 'history-card';
        card.setAttribute('data-run-id', run.runId);
        
        let badgeClass = 'idle';
        if (run.status === 'success') badgeClass = 'success';
        else if (run.status === 'error') badgeClass = 'error';
        
        card.innerHTML = `
          <div class="history-card-header">
            <span class="status-indicator ${badgeClass}">${run.status}</span>
            <span class="history-card-date">${run.timestamp}</span>
          </div>
          <div class="history-card-query">"${run.query}"</div>
          <div class="history-card-meta">
            <span>Steps: ${run.steps ? run.steps.length : 0}</span>
            <div class="history-card-stats">
              <span>${(run.elapsedTime / 1000).toFixed(1)}s</span>
              <span>•</span>
              <span>${run.totalTokens.toLocaleString()} tokens</span>
            </div>
          </div>
        `;
        
        card.addEventListener('click', () => {
          loadHistoricalRun(run);
        });
        
        historyList.appendChild(card);
      });
    });
  }

  // Helper: Open a past run details into active screens
  function loadHistoricalRun(run) {
    console.log("[PageIndex Popup] Loading past run into view:", run.runId);
    loadedRun = run;
    window.activeStepTrees = {}; // Clear active map
    
    statusBadge.textContent = run.status;
    let badgeClass = 'idle';
    if (run.status === 'success') badgeClass = 'success';
    else if (run.status === 'error') badgeClass = 'error';
    statusBadge.className = `status-indicator ${badgeClass}`;
    statusText.textContent = `Viewing history: "${run.query}"`;
    
    statTime.textContent = `${(run.elapsedTime / 1000).toFixed(1)}s`;
    // Estimate calls
    const calls = run.steps.length * 2;
    statCalls.textContent = calls;
    statTokens.textContent = run.totalTokens.toLocaleString();
    
    logsList.innerHTML = '';
    if (!run.steps || run.steps.length === 0) {
      logsList.innerHTML = '<div class="empty-state"><p>No step logs stored.</p></div>';
    } else {
      run.steps.forEach(step => {
        const card = document.createElement('div');
        card.className = 'log-item';
        card.setAttribute('data-step', step.stepNumber);
        
        let html = `
          <div class="log-header">
            <span>PLANNER DECISION (Step ${step.stepNumber})</span>
          </div>
          <div class="log-text"><strong>Goal step:</strong> ${step.nextStep || 'Unknown'}</div>
          <div class="log-reasoning"><strong>Reasoning:</strong> ${step.plannerReasoning}</div>
        `;
        
        if (step.navigatorReasoning) {
          html += `
            <div class="log-header" style="margin-top: 8px; color: var(--accent);">
              <span>NAVIGATOR COMMANDS</span>
            </div>
            <div class="log-reasoning" style="border-left-color: var(--accent);">
              <strong>Reasoning:</strong> ${step.navigatorReasoning}
            </div>
          `;
        }
        
        if (step.actions && step.actions.length > 0) {
          html += `
            <div class="log-actions" style="margin-top: 6px;">
              ${step.actions.map(act => `<span class="log-action-tag">${act}</span>`).join('')}
            </div>
          `;
        }
        
        card.innerHTML = html;
        logsList.appendChild(card);
      });
    }
    
    // Build tree version dropdown
    treeStepSelect.innerHTML = '';
    if (run.steps && run.steps.length > 0) {
      run.steps.forEach((step, idx) => {
        const opt = document.createElement('option');
        opt.value = idx;
        opt.textContent = `Step ${step.stepNumber} - (${step.url ? step.url.split('/')[2] : 'Page'})`;
        treeStepSelect.appendChild(opt);
      });
      // Load first step tree
      treeView.textContent = renderAsciiTree(run.steps[0].tree);
    } else {
      treeView.textContent = 'No page index trees recorded.';
    }
    
    // Select styling card
    document.querySelectorAll('.history-card').forEach(c => {
      c.style.borderColor = '';
      c.style.background = '';
      if (c.getAttribute('data-run-id') === run.runId) {
        c.style.borderColor = 'var(--primary)';
        c.style.background = 'rgba(99, 102, 241, 0.08)';
      }
    });
    
    // Switch to steps tab
    const tabBtn = document.querySelector('[data-tab="logs-tab"]');
    if (tabBtn) tabBtn.click();
  }

  // Clear history action
  clearHistoryBtn.addEventListener('click', () => {
    if (confirm('Clear all conversation histories?')) {
      chrome.storage.local.remove('history_runs', () => {
        console.log("[PageIndex Popup] Local history records removed.");
        loadAndRenderHistory();
      });
    }
  });

  // Selector logic for page tree dropdown versions
  treeStepSelect.addEventListener('change', () => {
    const val = treeStepSelect.value;
    console.log("[PageIndex Popup] Changing tree index visualization view for select value:", val);
    
    if (val === 'current') {
      chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
        if (!tab) return;
        chrome.tabs.sendMessage(tab.id, { action: 'BUILD_PAGE_TREE' }, (res) => {
          if (res && res.success) {
            treeView.textContent = renderAsciiTree(res.tree);
          }
        });
      });
    } else if (val.startsWith('step_')) {
      if (window.activeStepTrees && window.activeStepTrees[val]) {
        treeView.textContent = renderAsciiTree(window.activeStepTrees[val]);
      }
    } else {
      const idx = parseInt(val);
      if (loadedRun && loadedRun.steps && loadedRun.steps[idx]) {
        treeView.textContent = renderAsciiTree(loadedRun.steps[idx].tree);
      }
    }
  });

  // Helper: Format hierarchical tree structure into beautiful ASCII
  function renderAsciiTree(node, depth = 0, prefix = '') {
    if (!node) return '';
    let result = '';
    
    // Determine icon
    let icon = '📁';
    let label = node.title || node.type || 'Section';
    if (node.id === 'root') {
      icon = '📄';
      label = `[Root] ${node.title}`;
    } else if (node.type === 'form') {
      icon = '📝';
    }
    
    result += `${prefix}${icon} ${label} (${node.id})\n`;
    
    // Render child elements in this section
    const newPrefix = prefix + '│   ';
    if (node.elements && node.elements.length > 0) {
      node.elements.forEach((el, index) => {
        const isLastEl = (index === node.elements.length - 1) && (!node.children || node.children.length === 0);
        const branch = isLastEl ? '└── ' : '├── ';
        let elIcon = '🖱️';
        if (el.tagName === 'input') elIcon = '⌨️';
        if (el.tagName === 'textarea') elIcon = '⌨️';
        if (el.tagName === 'select') elIcon = '🔽';
        
        result += `${newPrefix}${branch}${elIcon} [${el.tagName}] "${el.label}" (${el.id})\n`;
      });
    }
    
    // Render sub-sections
    if (node.children && node.children.length > 0) {
      node.children.forEach((child, index) => {
        const isLastChild = index === node.children.length - 1;
        const branch = isLastChild ? '└── ' : '├── ';
        const childPrefix = prefix + (isLastChild ? '    ' : '│   ');
        result += renderAsciiTree(child, depth + 1, prefix + branch);
      });
    }
    
    return result;
  }

  // Helper: Update running stopwatch timer
  function startTimer() {
    startTime = Date.now();
    clearInterval(timerInterval);
    timerInterval = setInterval(() => {
      const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
      statTime.textContent = `${elapsed}s`;
    }, 100);
  }

  function stopTimer() {
    clearInterval(timerInterval);
  }

  // Restore UI controls
  function setUIState(running) {
    if (running) {
      runBtn.disabled = true;
      runBtn.style.opacity = '0.6';
      runBtnText.textContent = 'Running...';
      btnLoader.classList.remove('hidden');
      stopBtn.classList.remove('hidden');
      queryInput.disabled = true;
    } else {
      runBtn.disabled = false;
      runBtn.style.opacity = '1';
      runBtnText.textContent = 'Run Agent';
      btnLoader.classList.add('hidden');
      stopBtn.classList.add('hidden');
      queryInput.disabled = false;
      stopTimer();
    }
  }

  // Run button handler
  runBtn.addEventListener('click', async () => {
    const query = queryInput.value.trim();
    console.log(`[PageIndex Popup] Run Agent clicked. Objective: "${query}"`);
    if (!query) return;

    // Load credentials
    chrome.storage.local.get(['apiKey', 'apiEndpoint', 'modelName'], async (res) => {
      if (!res.apiKey) {
        settingsPane.classList.remove('hidden');
        alert('Please save your OpenAI API key in settings before running.');
        return;
      }

      // Find active tab
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab) {
        alert('Cannot execute agent: No active browser tab found.');
        return;
      }

      // Reset statistics
      logsList.innerHTML = '';
      treeView.textContent = 'Indexing page...';
      statTime.textContent = '0.0s';
      statCalls.textContent = '0';
      statTokens.textContent = '0';
      llmCallsCount = 0;
      loadedRun = null;
      window.activeStepTrees = {};
      treeStepSelect.innerHTML = '<option value="current">Current Page Tree</option>';
      
      setUIState(true);
      startTimer();

      console.log("[PageIndex Popup] Sending START_AGENT_RUN to background script...");
      chrome.runtime.sendMessage({
        action: 'START_AGENT_RUN',
        tabId: tab.id,
        query: query,
        apiKey: res.apiKey,
        apiEndpoint: res.apiEndpoint || null,
        modelName: res.modelName || 'gpt-4o-mini'
      }, (response) => {
        if (chrome.runtime.lastError) {
          console.error("[PageIndex Popup] START_AGENT_RUN failed:", chrome.runtime.lastError.message);
          statusBadge.textContent = 'Error';
          statusBadge.className = 'status-indicator error';
          statusText.textContent = 'Failed to communicate with background script.';
          setUIState(false);
          return;
        }
        if (!response || !response.success) {
          console.error("[PageIndex Popup] Background script start rejected:", response);
          statusBadge.textContent = 'Error';
          statusBadge.className = 'status-indicator error';
          statusText.textContent = 'Failed to spawn background worker process.';
          setUIState(false);
        }
      });
    });
  });

  // Stop button handler
  stopBtn.addEventListener('click', () => {
    console.log("[PageIndex Popup] Cancel button clicked. Stopping background execution...");
    chrome.runtime.sendMessage({ action: 'CANCEL_AGENT_RUN' }, () => {
      if (chrome.runtime.lastError) {
        console.warn("[PageIndex Popup] CANCEL_AGENT_RUN error:", chrome.runtime.lastError.message);
      }
      setUIState(false);
      statusBadge.textContent = 'Cancelled';
      statusBadge.className = 'status-indicator idle';
      statusText.textContent = 'Agent aborted by user.';
    });
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === 'HISTORY_UPDATED') {
      loadAndRenderHistory();
      return;
    }
    
    if (message.type !== 'AGENT_UPDATE') return;
    console.log("[PageIndex Popup] Received state update message:", message);

    // Update status bar
    statusText.textContent = message.message;
    
    // Set badge style
    statusBadge.textContent = message.status;
    if (['planning', 'navigating', 'executing'].includes(message.status)) {
      statusBadge.className = 'status-indicator active';
    } else if (message.status === 'success') {
      statusBadge.className = 'status-indicator success';
      setUIState(false);
    } else if (message.status === 'error') {
      statusBadge.className = 'status-indicator error';
      setUIState(false);
    } else if (message.status === 'cancelled') {
      statusBadge.className = 'status-indicator idle';
      setUIState(false);
    }

    // Populate Page Tree structure tab if generated
    if (message.tree) {
      treeView.textContent = renderAsciiTree(message.tree);
      
      // Also register this tree dynamically in activeStepTrees map for the dropdown
      const stepMatch = message.message.match(/Step (\d+):/);
      if (stepMatch && stepMatch[1]) {
        const stepNum = stepMatch[1];
        const key = `step_${stepNum}`;
        window.activeStepTrees[key] = message.tree;
        
        // Add dropdown option if it doesn't exist
        const exists = Array.from(treeStepSelect.options).some(o => o.value === key);
        if (!exists) {
          const opt = document.createElement('option');
          opt.value = key;
          opt.textContent = `Step ${stepNum} (active traversal)`;
          treeStepSelect.appendChild(opt);
        }
      }
    }

    // Increment API calls on planner/navigator step completion
    if (message.latency) {
      llmCallsCount += (message.navigatorReasoning ? 2 : 1);
      statCalls.textContent = llmCallsCount;
    }

    // Track total token counts
    if (message.tokens) {
      statTokens.textContent = message.tokens.toLocaleString();
    }

    // Append log card for new agent steps
    if (message.plannerReasoning) {
      // Check if we already have a log card for this planner step
      let card = document.querySelector(`.log-item[data-step="${message.message}"]`);
      if (!card) {
        card = document.createElement('div');
        card.className = 'log-item';
        card.setAttribute('data-step', message.message);
        logsList.appendChild(card);
      }

      // Construct card HTML
      let html = `
        <div class="log-header">
          <span>PLANNER DECISION</span>
          ${message.latency ? `<span class="log-latency">${(message.latency / 1000).toFixed(1)}s</span>` : ''}
        </div>
        <div class="log-text"><strong>Goal step:</strong> ${message.nextStep || 'Unknown'}</div>
        <div class="log-reasoning"><strong>Reasoning:</strong> ${message.plannerReasoning}</div>
      `;

      if (message.navigatorReasoning) {
        html += `
          <div class="log-header" style="margin-top: 8px; color: var(--accent);">
            <span>NAVIGATOR COMMANDS</span>
          </div>
          <div class="log-reasoning" style="border-left-color: var(--accent);">
            <strong>Reasoning:</strong> ${message.navigatorReasoning}
          </div>
        `;
      }

      if (message.actions && message.actions.length > 0) {
        html += `
          <div class="log-actions" style="margin-top: 6px;">
            ${message.actions.map(act => `<span class="log-action-tag">${act}</span>`).join('')}
          </div>
        `;
      }

      card.innerHTML = html;
      
      // Auto scroll logs panel
      logsList.scrollTop = logsList.scrollHeight;
    }
  });
});
