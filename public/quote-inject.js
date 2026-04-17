/**
 * quote-inject.js
 *
 * Injected into HAPI hub pages by hapi-remote proxy.
 * Adds ChatGPT-style text selection → quote functionality:
 *   1. User selects text in a message bubble
 *   2. A floating "Quote" button appears near the selection
 *   3. Clicking it inserts the quoted text into the composer as "> ..." prefix
 */

(function () {
  'use strict';

  // ── Config ──
  const QUOTE_PREFIX = '> ';
  const DEBOUNCE_MS = 200;
  const BUTTON_OFFSET_Y = -40;

  // ── State ──
  let btn = null;
  let debounceTimer = null;

  // ── Create floating button ──
  function createButton() {
    const el = document.createElement('div');
    el.id = '__hapi-quote-btn';
    el.innerHTML = `
      <style>
        #__hapi-quote-btn {
          position: fixed;
          z-index: 99999;
          display: none;
          pointer-events: auto;
        }
        #__hapi-quote-btn button {
          display: flex;
          align-items: center;
          gap: 5px;
          padding: 6px 14px;
          font-size: 13px;
          font-weight: 600;
          font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif;
          color: #fff;
          background: #3b82f6;
          border: none;
          border-radius: 8px;
          cursor: pointer;
          box-shadow: 0 4px 16px rgba(0,0,0,0.3), 0 0 0 1px rgba(255,255,255,0.1);
          transition: background 0.15s, transform 0.1s;
          -webkit-tap-highlight-color: transparent;
          user-select: none;
          -webkit-user-select: none;
        }
        #__hapi-quote-btn button:hover {
          background: #2563eb;
        }
        #__hapi-quote-btn button:active {
          transform: scale(0.95);
        }
        #__hapi-quote-btn svg {
          width: 14px; height: 14px;
          fill: currentColor;
        }
      </style>
      <button>
        <svg viewBox="0 0 24 24"><path d="M6 17h3l2-4V7H5v6h3zm8 0h3l2-4V7h-6v6h3z"/></svg>
        Quote
      </button>
    `;
    document.body.appendChild(el);
    el.querySelector('button').addEventListener('click', onQuoteClick);
    // Prevent the button click from clearing the selection
    el.addEventListener('mousedown', (e) => e.preventDefault());
    return el;
  }

  // ── Find the composer input ──
  function findComposer() {
    // HAPI uses a contentEditable div or textarea for the composer
    // Try multiple selectors to be resilient to version changes
    const candidates = [
      // contentEditable composer
      () => document.querySelector('[contenteditable="true"][data-placeholder]'),
      () => document.querySelector('[contenteditable="true"][role="textbox"]'),
      () => document.querySelector('[contenteditable="true"]'),
      // textarea fallback
      () => document.querySelector('textarea[placeholder]'),
      () => document.querySelector('textarea'),
    ];
    for (const fn of candidates) {
      const el = fn();
      if (el) return el;
    }
    return null;
  }

  // ── Insert text into composer ──
  function insertIntoComposer(text) {
    const composer = findComposer();
    if (!composer) {
      console.warn('[quote-inject] composer not found');
      return false;
    }

    const isContentEditable = composer.contentEditable === 'true';

    if (isContentEditable) {
      // Focus and move cursor to end
      composer.focus();
      const sel = window.getSelection();
      sel.selectAllChildren(composer);
      sel.collapseToEnd();

      // Insert text via execCommand (triggers React's onChange)
      document.execCommand('insertText', false, text);

      // Also dispatch input event as backup
      composer.dispatchEvent(new InputEvent('input', {
        bubbles: true,
        cancelable: true,
        inputType: 'insertText',
        data: text,
      }));
    } else {
      // textarea / input
      composer.focus();
      const start = composer.selectionStart || 0;
      const end = composer.selectionEnd || 0;
      const before = composer.value.substring(0, start);
      const after = composer.value.substring(end);
      composer.value = before + text + after;
      composer.selectionStart = composer.selectionEnd = start + text.length;

      // Trigger React state update
      const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype, 'value'
      )?.set;
      if (nativeInputValueSetter) {
        nativeInputValueSetter.call(composer, composer.value);
      }
      composer.dispatchEvent(new Event('input', { bubbles: true }));
      composer.dispatchEvent(new Event('change', { bubbles: true }));
    }

    return true;
  }

  // ── Format selected text as quote ──
  function formatQuote(text) {
    const lines = text.split('\n');
    const quoted = lines.map((l) => QUOTE_PREFIX + l).join('\n');
    return quoted + '\n\n';
  }

  // ── Check if selection is inside a message area ──
  function isInsideMessage(node) {
    let el = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
    while (el) {
      // HAPI message bubbles
      if (el.className && typeof el.className === 'string') {
        const cls = el.className.toLowerCase();
        if (
          cls.includes('bubble') ||
          cls.includes('message') ||
          cls.includes('markdown') ||
          cls.includes('prose')
        ) {
          return true;
        }
      }
      // Also check data attributes and roles
      if (el.getAttribute?.('data-message-id')) return true;
      if (el.getAttribute?.('role') === 'article') return true;
      el = el.parentElement;
    }
    return false;
  }

  // ── Position and show the button ──
  function showButton(rect) {
    if (!btn) btn = createButton();
    const x = rect.left + rect.width / 2;
    const y = rect.top + BUTTON_OFFSET_Y;
    // Clamp to viewport
    const bw = 100; // approximate button width
    const clampedX = Math.max(bw / 2 + 8, Math.min(x, window.innerWidth - bw / 2 - 8));
    const clampedY = Math.max(8, y);
    btn.style.left = clampedX + 'px';
    btn.style.top = clampedY + 'px';
    btn.style.transform = 'translateX(-50%)';
    btn.style.display = 'block';
  }

  function hideButton() {
    if (btn) btn.style.display = 'none';
  }

  // ── Handle quote click ──
  function onQuoteClick(e) {
    e.preventDefault();
    e.stopPropagation();
    const sel = window.getSelection();
    const text = sel?.toString().trim();
    if (!text) {
      hideButton();
      return;
    }
    const quoted = formatQuote(text);
    const ok = insertIntoComposer(quoted);
    if (ok) {
      // Clear selection
      sel.removeAllRanges();
    }
    hideButton();
  }

  // ── Listen for selection changes ──
  function onSelectionChange() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.toString().trim()) {
        hideButton();
        return;
      }
      // Check if selection is inside a message
      const anchor = sel.anchorNode;
      const focus = sel.focusNode;
      if (!isInsideMessage(anchor) && !isInsideMessage(focus)) {
        hideButton();
        return;
      }
      // Don't show if selection is inside the composer
      const composer = findComposer();
      if (composer && (composer.contains(anchor) || composer.contains(focus))) {
        hideButton();
        return;
      }
      const range = sel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        hideButton();
        return;
      }
      showButton(rect);
    }, DEBOUNCE_MS);
  }

  // ── Hide on click outside ──
  function onDocumentClick(e) {
    if (btn && !btn.contains(e.target)) {
      // Small delay to let selection events settle
      setTimeout(hideButton, 50);
    }
  }

  // ── Touch support: show button after long-press text selection ──
  function onTouchEnd() {
    // On touch devices, selection is finalized on touchend
    setTimeout(() => onSelectionChange(), 300);
  }

  // ── Init ──
  document.addEventListener('selectionchange', onSelectionChange);
  document.addEventListener('mousedown', onDocumentClick);
  document.addEventListener('touchend', onTouchEnd);

  console.log('[quote-inject] loaded — select text in messages to quote');
})();
