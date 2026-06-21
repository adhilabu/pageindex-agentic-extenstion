// PageIndex content script
// Injects transient IDs, builds the hierarchical page tree, and executes actions.

let elementMap = new Map();
let elementIdCounter = 0;

// Helper: Check if element is visible
function isVisible(el) {
  if (!el) return false;
  if (el.nodeType !== Node.ELEMENT_NODE) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none') return false;
  if (style.visibility === 'hidden') return false;
  if (style.opacity === '0') return false;
  
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return false;
  
  return true;
}

// Helper: Get label or text for an element
function getElementLabel(el) {
  if (el.getAttribute('aria-label')) {
    return el.getAttribute('aria-label').trim();
  }
  
  // Find associated <label> elements
  if (el.labels && el.labels.length > 0) {
    const labelText = Array.from(el.labels)
      .map(l => l.textContent.trim())
      .filter(Boolean)
      .join(' ');
    if (labelText) return labelText;
  }
  
  // Fallbacks: placeholder, name, title, text content
  const placeholder = el.getAttribute('placeholder');
  if (placeholder) return `Placeholder: ${placeholder}`;
  
  const name = el.getAttribute('name');
  if (name) return `Name: ${name}`;
  
  const title = el.getAttribute('title');
  if (title) return `Title: ${title}`;
  
  // Check child image alt/title
  const img = el.querySelector('img');
  if (img) {
    const alt = img.getAttribute('alt') || img.getAttribute('title');
    if (alt) return `Image: ${alt.trim()}`;
  }

  // Check child SVG titles or labels
  const svg = el.querySelector('svg');
  if (svg) {
    const svgTitle = svg.querySelector('title');
    if (svgTitle && svgTitle.textContent.trim()) {
      return `Icon: ${svgTitle.textContent.trim()}`;
    }
    const svgLabel = svg.getAttribute('aria-label') || svg.getAttribute('title');
    if (svgLabel) return `Icon: ${svgLabel.trim()}`;
  }

  const textContent = el.textContent ? el.textContent.trim() : '';
  if (textContent && textContent.length < 100) return textContent;
  
  // Check preceding text nodes
  let prev = el.previousSibling;
  while (prev) {
    if (prev.nodeType === Node.TEXT_NODE && prev.textContent.trim()) {
      return prev.textContent.trim();
    }
    if (prev.nodeType === Node.ELEMENT_NODE) {
      const text = prev.textContent.trim();
      if (text && text.length < 50) return text;
      break;
    }
    prev = prev.previousSibling;
  }
  
  // Check class or ID names for semantic fallback
  const identifierString = `${el.className || ''} ${el.id || ''}`.toLowerCase();
  const keywords = ['avatar', 'profile', 'user', 'menu', 'notifications', 'search', 'settings', 'logo', 'cart', 'nav', 'home', 'account'];
  for (const kw of keywords) {
    if (identifierString.includes(kw)) {
      return `[${kw.toUpperCase()} Button]`;
    }
  }
  
  return el.tagName.toLowerCase();
}

// Helper: Check if element is interactable
function isInteractable(el) {
  if (!isVisible(el)) return false;
  
  const tagName = el.tagName.toUpperCase();
  if (['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'A'].includes(tagName)) {
    // If it's a hidden type of input, it's not interactable
    if (tagName === 'INPUT' && el.type === 'hidden') return false;
    return true;
  }
  
  // Custom ARIA roles or elements with click handlers
  const role = el.getAttribute('role');
  if (role && ['button', 'link', 'checkbox', 'tab', 'menuitem', 'option'].includes(role.toLowerCase())) {
    return true;
  }
  
  if (el.hasAttribute('onclick') || el.style.cursor === 'pointer') {
    return true;
  }
  
  return false;
}

// Main: Parse the DOM and build a hierarchical tree representation
function buildPageTree() {
  console.log("[PageIndex Content] Building page tree structure...");
  elementMap.clear();
  elementIdCounter = 0;
  
  const root = {
    id: "root",
    title: document.title || "Web Page",
    type: "root",
    elements: [],
    children: []
  };
  
  let currentSection = root;
  const sectionStack = [root];
  
  // Recursive DFS traversal to maintain order and structure
  function traverse(node) {
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    
    const tagName = node.tagName.toUpperCase();
    
    // Check if we should create a new section node
    const isHeading = /^(H[1-6])$/.test(tagName);
    const isSectionContainer = ['NAV', 'FORM', 'MAIN', 'SECTION', 'ASIDE', 'HEADER', 'FOOTER'].includes(tagName);
    const role = node.getAttribute('role');
    const isSemanticRegion = role && ['region', 'dialog', 'navigation', 'form', 'main'].includes(role.toLowerCase());
    
    if ((isHeading || isSectionContainer || isSemanticRegion) && isVisible(node)) {
      let sectionTitle = "";
      if (isHeading) {
        sectionTitle = node.textContent.trim();
      } else {
        sectionTitle = node.getAttribute('aria-label') || 
                       node.getAttribute('id') || 
                       tagName.toLowerCase();
      }
      
      const newSection = {
        id: `sec_${++elementIdCounter}`,
        title: sectionTitle || `Section: ${tagName.toLowerCase()}`,
        type: tagName.toLowerCase(),
        elements: [],
        children: []
      };
      
      // Determine nesting based on stack depth (simplistic: heading level or child relationship)
      if (isHeading) {
        const headingLevel = parseInt(tagName.substring(1));
        // Pop until we find a parent that is of lower level or is the root
        while (sectionStack.length > 1) {
          const top = sectionStack[sectionStack.length - 1];
          if (top.type.startsWith('h')) {
            const topLevel = parseInt(top.type.substring(1));
            if (topLevel >= headingLevel) {
              sectionStack.pop();
            } else {
              break;
            }
          } else {
            // Container section - keep it
            break;
          }
        }
      }
      
      const parent = sectionStack[sectionStack.length - 1];
      parent.children.push(newSection);
      sectionStack.push(newSection);
      currentSection = newSection;
    }
    
    // Check if element itself is interactable
    if (isInteractable(node)) {
      const id = `el_${++elementIdCounter}`;
      node.setAttribute('data-pageindex-id', id);
      
      const elData = {
        id: id,
        tagName: tagName.toLowerCase(),
        role: node.getAttribute('role') || tagName.toLowerCase(),
        label: getElementLabel(node),
        type: node.getAttribute('type') || undefined
      };
      
      // Store reference to physical node
      elementMap.set(id, node);
      
      currentSection.elements.push(elData);
    }
    
    // Traverse children
    for (let i = 0; i < node.childNodes.length; i++) {
      traverse(node.childNodes[i]);
    }
    
    // If we pushed a section, pop it once we finish traversing its children
    if ((isHeading || isSectionContainer || isSemanticRegion) && isVisible(node)) {
      if (sectionStack.length > 1 && sectionStack[sectionStack.length - 1] === currentSection) {
        sectionStack.pop();
        currentSection = sectionStack[sectionStack.length - 1];
      }
    }
  }
  
  traverse(document.body);
  
  // Clean up empty sections (those with no elements and no children)
  function pruneTree(section) {
    section.children = section.children.filter(child => {
      pruneTree(child);
      return child.elements.length > 0 || child.children.length > 0;
    });
  }
  
  pruneTree(root);
  console.log("[PageIndex Content] Page tree built. Total interactable elements mapped: " + elementMap.size);
  return root;
}

// Action Executor: Simulates clicks, keyboard inputs, etc.
async function executeAction(actionString) {
  console.log("[PageIndex Content] Executing action: " + actionString);
  try {
    // Parse action, e.g., click("el_1") or type("el_2", "text")
    const match = actionString.match(/^(\w+)\(([^)]+)\)$/);
    if (!match) throw new Error(`Invalid action syntax: ${actionString}`);
    
    const command = match[1];
    const argsStr = match[2];
    
    // Parse arguments, handling quotes
    const args = [];
    let currentArg = "";
    let inQuotes = false;
    let quoteChar = "";
    
    for (let i = 0; i < argsStr.length; i++) {
      const char = argsStr[i];
      if ((char === '"' || char === "'") && (i === 0 || argsStr[i - 1] !== '\\')) {
        if (inQuotes && char === quoteChar) {
          inQuotes = false;
        } else if (!inQuotes) {
          inQuotes = true;
          quoteChar = char;
        }
      } else if (char === ',' && !inQuotes) {
        args.push(currentArg.trim());
        currentArg = "";
      } else {
        currentArg += char;
      }
    }
    args.push(currentArg.trim());
    
    // Strip quotes from string arguments
    const cleanedArgs = args.map(arg => {
      if ((arg.startsWith('"') && arg.endsWith('"')) || (arg.startsWith("'") && arg.endsWith("'"))) {
        return arg.substring(1, arg.length - 1).replace(/\\/g, '');
      }
      return arg;
    });
    
    const elementId = cleanedArgs[0];
    const el = elementMap.get(elementId);
    
    if (!el && command !== 'wait') {
      throw new Error(`Element with id ${elementId} not found in the current page state.`);
    }
    
    switch (command.toLowerCase()) {
      case 'click':
        console.log("[PageIndex Content] Clicking element:", el);
        el.scrollIntoView({ block: 'center', behavior: 'instant' });
        el.focus();
        
        // Dispatch mouse events to ensure standard React/JS click handlers catch it
        el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
        el.click();
        break;
        
      case 'type':
        const text = cleanedArgs[1] || '';
        console.log(`[PageIndex Content] Typing "${text}" into element:`, el);
        el.scrollIntoView({ block: 'center', behavior: 'instant' });
        el.focus();
        
        el.value = text;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        
        // Also simulate keypresses for React/Angular bindings
        for (let i = 0; i < text.length; i++) {
          const charCode = text.charCodeAt(i);
          el.dispatchEvent(new KeyboardEvent('keydown', { keyCode: charCode, bubbles: true }));
          el.dispatchEvent(new KeyboardEvent('keypress', { keyCode: charCode, bubbles: true }));
          el.dispatchEvent(new KeyboardEvent('keyup', { keyCode: charCode, bubbles: true }));
        }
        break;
        
      case 'select':
        const val = cleanedArgs[1] || '';
        console.log(`[PageIndex Content] Selecting "${val}" in dropdown:`, el);
        el.scrollIntoView({ block: 'center', behavior: 'instant' });
        el.focus();
        el.value = val;
        el.dispatchEvent(new Event('change', { bubbles: true }));
        break;
        
      case 'wait':
        const ms = parseInt(cleanedArgs[0]) || 1000;
        console.log(`[PageIndex Content] Waiting for ${ms}ms`);
        await new Promise(resolve => setTimeout(resolve, ms));
        break;
        
      default:
        throw new Error(`Unsupported action command: ${command}`);
    }
    
    console.log("[PageIndex Content] Action executed successfully: " + actionString);
    return { success: true, message: `Successfully executed: ${actionString}` };
  } catch (err) {
    console.error("[PageIndex Content] Action execution failed:", err);
    return { success: false, error: err.message };
  }
}

// Listener for messages from popup or background script
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  console.log("[PageIndex Content] Received request action: " + request.action, request);
  if (request.action === 'BUILD_PAGE_TREE') {
    try {
      const tree = buildPageTree();
      sendResponse({ success: true, tree: tree, url: window.location.href });
    } catch (e) {
      sendResponse({ success: false, error: e.message });
    }
  } 
  else if (request.action === 'GET_SECTION_DETAILS') {
    // Returns full interactable list for a specific section ID
    const sectionId = request.sectionId;
    let foundSection = null;
    
    function findSection(sec, id) {
      if (sec.id === id) {
        foundSection = sec;
        return;
      }
      // Defensive fallback: check if the targeted ID matches any element inside this section's direct elements
      if (sec.elements && sec.elements.some(el => el.id === id)) {
        foundSection = sec;
        return;
      }
      for (const child of sec.children) {
        findSection(child, id);
        if (foundSection) return;
      }
    }
    
    const tree = buildPageTree();
    findSection(tree, sectionId);
    
    if (foundSection) {
      sendResponse({ success: true, elements: foundSection.elements });
    } else {
      sendResponse({ success: false, error: `Section ${sectionId} not found.` });
    }
  }
  else if (request.action === 'EXECUTE_ACTIONS') {
    (async () => {
      const results = [];
      for (const act of request.actions) {
        const res = await executeAction(act);
        results.push(res);
        if (!res.success) break; // Stop on first failure
      }
      sendResponse({ success: true, results: results });
    })();
    return true; // async response
  }
  return false; // synchronous responses close channel immediately
});
