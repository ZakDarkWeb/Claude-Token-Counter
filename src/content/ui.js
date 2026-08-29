(() => {
	'use strict';

	const CC = (globalThis.ClaudeCounter = globalThis.ClaudeCounter || {});

	/** Returns false if extension context has been invalidated (e.g. after reload). */
	function _ctxOk() {
		try { return !!(chrome.runtime && chrome.runtime.id); } catch { return false; }
	}
	/** Safe chrome.storage.local.get — swallows context-invalidated errors. */
	function _safeGet(keys, cb) {
		if (!_ctxOk()) { cb({}); return; }
		try { _safeGet(keys, cb); } catch { cb({}); }
	}
	/** Safe chrome.storage.local.set — swallows context-invalidated errors. */
	function _safeSet(obj) {
		if (!_ctxOk()) return;
		try { chrome.storage.local.set(obj); } catch { /* context gone */ }
	}

	function formatSeconds(totalSeconds) {
		const minutes = Math.floor(totalSeconds / 60);
		const seconds = totalSeconds % 60;
		return `${minutes}:${String(seconds).padStart(2, '0')}`;
	}

	function formatResetCountdown(timestampMs) {
		const diffMs = timestampMs - Date.now();
		if (diffMs <= 0) return '0m';

		const totalMinutes = Math.round(diffMs / (1000 * 60));
		if (totalMinutes < 60) return `${totalMinutes}m`;

		const hours = Math.floor(totalMinutes / 60);
		const minutes = totalMinutes % 60;
		if (hours < 24) return `${hours}h ${minutes}m`;

		const days = Math.floor(hours / 24);
		const remHours = hours % 24;
		return `${days}d ${remHours}h`;
	}

	function setupTooltip(element, tooltip, { topOffset = 10 } = {}) {
		if (!element || !tooltip) return;
		if (element.hasAttribute('data-tooltip-setup')) return;
		element.setAttribute('data-tooltip-setup', 'true');
		element.classList.add('cc-tooltipTrigger');

		let pressTimer;
		let hideTimer;

		const show = () => {
			const rect = element.getBoundingClientRect();
			tooltip.style.opacity = '1';
			const tipRect = tooltip.getBoundingClientRect();

			let left = rect.left + rect.width / 2;
			if (left + tipRect.width / 2 > window.innerWidth) left = window.innerWidth - tipRect.width / 2 - 10;
			if (left - tipRect.width / 2 < 0) left = tipRect.width / 2 + 10;

			let top = rect.top - tipRect.height - topOffset;
			if (top < 10) top = rect.bottom + 10;

			tooltip.style.left = `${left}px`;
			tooltip.style.top = `${top}px`;
			tooltip.style.transform = 'translateX(-50%)';
		};

		const hide = () => {
			tooltip.style.opacity = '0';
			clearTimeout(hideTimer);
		};

		element.addEventListener('pointerdown', (e) => {
			if (e.pointerType === 'touch' || e.pointerType === 'pen') {
				pressTimer = setTimeout(() => {
					show();
					hideTimer = setTimeout(hide, 3000);
				}, 500);
			}
		});

		element.addEventListener('pointerup', () => clearTimeout(pressTimer));
		element.addEventListener('pointercancel', () => {
			clearTimeout(pressTimer);
			hide();
		});

		element.addEventListener('pointerenter', (e) => {
			if (e.pointerType === 'mouse') show();
		});

		element.addEventListener('pointerleave', (e) => {
			if (e.pointerType === 'mouse') hide();
		});
	}

	function makeTooltip(title, body, footer) {
		const tip = document.createElement('div');
		tip.className = 'cc-tooltip';
		let html = `<div class="cc-tooltip__title">${title}</div>`;
		html += `<div class="cc-tooltip__body">${body}</div>`;
		if (footer) {
			html += `<div class="cc-tooltip__footer">${footer}</div>`;
		}
		tip.innerHTML = html;
		document.body.appendChild(tip);
		return tip;
	}

	class CounterUI {
		constructor({ onUsageRefresh } = {}) {
			this.onUsageRefresh = onUsageRefresh || null;

			this.headerContainer = null;
			this.headerDisplay = null;
			this.lengthGroup = null;
			this.lengthDisplay = null;
			this.cachedDisplay = null;
			this.lengthBar = null;
			this.lengthTooltip = null;
			this.lastCachedUntilMs = null;
			this.pendingCache = false;

			this.usageLine = null;
			this.sessionUsageSpan = null;
			this.weeklyUsageSpan = null;
			this.sessionBar = null;
			this.sessionBarFill = null;
			this.weeklyBar = null;
			this.weeklyBarFill = null;
			this.sessionResetMs = null;
			this.weeklyResetMs = null;
			this.sessionMarker = null;
			this.weeklyMarker = null;
			this.sessionWindowStartMs = null;
			this.weeklyWindowStartMs = null;
			this.refreshingUsage = false;

			this.domObserver = null;

			this.settings = CC.CONST.DEFAULT_SETTINGS;
			this.recentDeltas = [];
			this.lastUsage = null;

			this.lengthTooltip = null;
			this.cacheTooltip = null;
			this.sessionTooltip = null;
			this.weeklyTooltip = null;
			this.savings = 0;
			this.liquidCard = null;
			this.liquidOrb = null;
			this.lastConversationTokens = null;
			this.lastModel = null;
		}

		getProgressChrome() {
			const root = document.documentElement;
			const modeDark = root.dataset?.mode === 'dark';
			const modeLight = root.dataset?.mode === 'light';
			const isDark = modeDark && !modeLight;

			return {
				strokeColor: isDark ? CC.COLORS.PROGRESS_OUTLINE_DARK : CC.COLORS.PROGRESS_OUTLINE_LIGHT,
				fillColor: isDark ? CC.COLORS.PROGRESS_FILL_DARK : CC.COLORS.PROGRESS_FILL_LIGHT,
				markerColor: isDark ? CC.COLORS.PROGRESS_MARKER_DARK : CC.COLORS.PROGRESS_MARKER_LIGHT,
				boldColor: isDark ? CC.COLORS.BOLD_DARK : CC.COLORS.BOLD_LIGHT
			};
		}

		refreshProgressChrome() {
			const { strokeColor, fillColor, markerColor } = this.getProgressChrome();

			const applyBarChrome = (bar, { fillWarn } = {}) => {
				if (!bar) return;
				bar.style.setProperty('--cc-stroke', strokeColor);
				bar.style.setProperty('--cc-fill', fillColor);
				bar.style.setProperty('--cc-fill-warn', fillWarn ?? fillColor);
				bar.style.setProperty('--cc-marker', markerColor);
			};

			applyBarChrome(this.lengthBar, { fillWarn: fillColor });
			applyBarChrome(this.sessionBar, { fillWarn: CC.COLORS.RED_WARNING });
			applyBarChrome(this.weeklyBar, { fillWarn: CC.COLORS.RED_WARNING });
		}

		initialize() {
			// Header container (tokens + cache timer)
			this.headerContainer = document.createElement('div');
			this.headerContainer.className = 'text-muted text-xs !px-1 cc-header';

			this.headerDisplay = document.createElement('span');
			this.headerDisplay.className = 'cc-headerItem';

			this.lengthGroup = document.createElement('span');
			this.lengthDisplay = document.createElement('span');
			this.cachedDisplay = document.createElement('span');
			this.savingsDisplay = document.createElement('span');
			this.savingsDisplay.className = 'text-emerald-500 font-semibold cc-hidden';
			this.cacheTimeSpan = null; // reference to inner time span

			this.lengthGroup.appendChild(this.lengthDisplay);
			this.headerDisplay.appendChild(this.lengthGroup);

			// Usage line (session + weekly)
			this._initUsageLine();

			this._setupTooltips();
			this._observeDom();
			this._observeTheme();
			this._loadSettingsAndListen();
			this._setupInputListener();

			// Liquid widget — defer until body is ready
			if (document.body) {
				this._initLiquidCard();
			} else {
				document.addEventListener('DOMContentLoaded', () => this._initLiquidCard(), { once: true });
			}
		}

		_loadSettingsAndListen() {
			_safeGet(['settings', 'recentDeltas', 'sessionSavings'], (res) => {
				if (res.settings) this.settings = res.settings;
				if (res.recentDeltas) this.recentDeltas = res.recentDeltas;
				this.savings = parseFloat(res.sessionSavings) || 0;
				this.applySettingsVisibility();
				if (this.lastUsage) this.setUsage(this.lastUsage);
				this._updateSavingsText();
			});

			chrome.storage.onChanged.addListener((changes) => {
				let settingsChanged = false;
				if (changes.settings) {
					this.settings = changes.settings.newValue || CC.CONST.DEFAULT_SETTINGS;
					settingsChanged = true;
				}
				if (changes.recentDeltas) {
					this.recentDeltas = changes.recentDeltas.newValue || [];
					settingsChanged = true;
				}
				if (changes.sessionSavings) {
					this.savings = parseFloat(changes.sessionSavings.newValue) || 0;
					this._updateSavingsText();
				}
				if (settingsChanged) {
					this.applySettingsVisibility();
					if (this.lastUsage) this.setUsage(this.lastUsage);
				}
			});
		}

		_updateSavingsText() {
			if (!this.savingsDisplay) return;
			if (this.savings > 0) {
				this.savingsDisplay.textContent = `saved $${this.savings.toFixed(2)}`;
				this.savingsDisplay.classList.remove('cc-hidden');
			} else {
				this.savingsDisplay.classList.add('cc-hidden');
			}
			this._renderHeader();
		}

		_initLiquidCard() {
			this.liquidCard = document.createElement('div');
			this.liquidCard.className = 'cc-liquid-card cc-hidden';

			const header = document.createElement('div');
			header.className = 'cc-liquid-card__header';
			header.innerHTML = `
				<span class="cc-liquid-card__title">Claude Core Capacity</span>
				<button class="cc-liquid-card__minimize" title="Minimize">
					<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
						<line x1="4" y1="12" x2="20" y2="12"></line>
					</svg>
				</button>
			`;

			const body = document.createElement('div');
			body.className = 'cc-liquid-card__body';

			const capsule = document.createElement('div');
			capsule.className = 'cc-liquid-capsule';

			const fluid = document.createElement('div');
			fluid.className = 'cc-liquid-fluid';

			const wave1 = document.createElement('div');
			wave1.className = 'cc-wave cc-wave--back';
			const wave2 = document.createElement('div');
			wave2.className = 'cc-wave cc-wave--front';

			fluid.appendChild(wave1);
			fluid.appendChild(wave2);

			this.projectedDrain = document.createElement('div');
			this.projectedDrain.className = 'cc-liquid-projected-drain cc-hidden';

			capsule.appendChild(fluid);
			capsule.appendChild(this.projectedDrain);

			const gloss = document.createElement('div');
			gloss.className = 'cc-capsule-gloss';
			capsule.appendChild(gloss);

			const info = document.createElement('div');
			info.className = 'cc-liquid-info';
			info.innerHTML = `
				<div class="cc-liquid-metric">
					<span class="cc-liquid-val cc-liquid-val--session cc-theme-safe">--</span>
					<span class="cc-liquid-lbl">Rate Limit Left</span>
				</div>
				<div class="cc-liquid-divider"></div>
				<div class="cc-liquid-metric">
					<span class="cc-liquid-val cc-liquid-val--context">--</span>
					<span class="cc-liquid-lbl">Chat Ctx Left</span>
				</div>
			`;

			body.appendChild(capsule);
			body.appendChild(info);

			this.liquidCard.appendChild(header);
			this.liquidCard.appendChild(body);

			this.liquidOrb = document.createElement('div');
			this.liquidOrb.className = 'cc-liquid-orb cc-hidden';
			this.liquidOrb.innerHTML = `
				<div class="cc-orb-waves">
					<div class="cc-orb-wave cc-orb-wave--1"></div>
					<div class="cc-orb-wave cc-orb-wave--2"></div>
				</div>
				<span class="cc-orb-text">--</span>
			`;

			document.body.appendChild(this.liquidCard);
			document.body.appendChild(this.liquidOrb);

			header.querySelector('.cc-liquid-card__minimize').addEventListener('click', () => {
				this.minimizeLiquidCard();
			});

			// Setup draggables
			this._makeDraggable(this.liquidCard, header, 'liquidCardPosition');
			this._makeDraggable(this.liquidOrb, this.liquidOrb, 'liquidOrbPosition', () => {
				this.maximizeLiquidCard();
			});

			// Replay any data that arrived before the widget was created
			if (this.lastUsage) this._updateWidgetSession(this.lastUsage);
			if (typeof this.lastConversationTokens === 'number') {
				this._updateWidgetContext(this.lastConversationTokens, this.lastModel);
			}
			this.applySettingsVisibility();
		}

		minimizeLiquidCard() {
			if (!this.liquidCard || !this.liquidOrb) return;
			this.liquidCard.classList.add('cc-hidden');
			this.liquidOrb.classList.remove('cc-hidden');
			_safeSet({ widgetMinimized: true });
		}

		maximizeLiquidCard() {
			if (!this.liquidCard || !this.liquidOrb) return;
			this.liquidOrb.classList.add('cc-hidden');
			this.liquidCard.classList.remove('cc-hidden');
			_safeSet({ widgetMinimized: false });
		}

		_makeDraggable(el, handle, storageKey, onClick) {
			let pos1 = 0, pos2 = 0, pos3 = 0, pos4 = 0;
			let dragDist = 0;
			
			_safeGet([storageKey], (res) => {
				if (res[storageKey]) {
					const pos = res[storageKey];
					el.style.bottom = 'auto';
					el.style.right = 'auto';
					el.style.left = pos.left + 'px';
					el.style.top = pos.top + 'px';
				}
			});

			handle.addEventListener('mousedown', dragMouseDown);
			handle.addEventListener('touchstart', dragTouchStart, { passive: true });

			if (onClick) {
				el.addEventListener('click', (e) => {
					if (dragDist > 6) return;
					onClick(e);
				});
			}

			function dragMouseDown(e) {
				if (e.target.closest('.cc-liquid-card__minimize')) return;
				dragDist = 0;
				pos3 = e.clientX;
				pos4 = e.clientY;
				document.addEventListener('mouseup', closeDragElement);
				document.addEventListener('mousemove', elementDrag);
			}

			function elementDrag(e) {
				pos1 = pos3 - e.clientX;
				pos2 = pos4 - e.clientY;
				pos3 = e.clientX;
				pos4 = e.clientY;
				dragDist += Math.abs(pos1) + Math.abs(pos2);
				
				const newTop = el.offsetTop - pos2;
				const newLeft = el.offsetLeft - pos1;
				
				el.style.bottom = 'auto';
				el.style.right = 'auto';
				el.style.top = newTop + 'px';
				el.style.left = newLeft + 'px';
			}

			function closeDragElement() {
				document.removeEventListener('mouseup', closeDragElement);
				document.removeEventListener('mousemove', elementDrag);
				
				_safeSet({
					[storageKey]: {
						top: el.offsetTop,
						left: el.offsetLeft
					}
				});
			}

			function dragTouchStart(e) {
				if (e.target.closest('.cc-liquid-card__minimize')) return;
				dragDist = 0;
				const touch = e.touches[0];
				pos3 = touch.clientX;
				pos4 = touch.clientY;
				document.addEventListener('touchend', closeTouchDrag);
				document.addEventListener('touchmove', elementTouchDrag, { passive: false });
			}

			function elementTouchDrag(e) {
				e.preventDefault();
				const touch = e.touches[0];
				pos1 = touch.clientX - pos3;
				pos2 = touch.clientY - pos4;
				pos3 = touch.clientX;
				pos4 = touch.clientY;
				dragDist += Math.abs(pos1) + Math.abs(pos2);

				const newTop = el.offsetTop + pos2;
				const newLeft = el.offsetLeft + pos1;

				el.style.bottom = 'auto';
				el.style.right = 'auto';
				el.style.top = newTop + 'px';
				el.style.left = newLeft + 'px';
			}

			function closeTouchDrag() {
				document.removeEventListener('touchend', closeTouchDrag);
				document.removeEventListener('touchmove', elementTouchDrag);
				_safeSet({
					[storageKey]: {
						top: el.offsetTop,
						left: el.offsetLeft
					}
				});
			}
		}

		// _updateWidgetContext: Context is SECONDARY — only updates text label.
		// Capsule fluid + orb are driven by _updateWidgetSession (rate limit).
		_updateWidgetContext(totalTokens, model) {
			if (!this.liquidCard || !this.liquidOrb) return;
			if (this.settings.showLiquidWidget === false) return;

			// Ensure card/orb visibility when session data hasn't arrived yet
			if (!this.lastUsage) {
				_safeGet(['widgetMinimized'], (res) => {
					const min = !!res.widgetMinimized;
					this.liquidCard.classList.toggle('cc-hidden', min);
					this.liquidOrb.classList.toggle('cc-hidden', !min);
				});
			}

			const spec = CC.getModelDetails(model);
			const usedPct = Math.max(0, Math.min(100, (totalTokens / spec.context) * 100));
			const leftPct = Math.max(0, Math.min(100, Math.round(100 - usedPct)));

			const ctxEl = this.liquidCard.querySelector('.cc-liquid-val--context');
			if (ctxEl) ctxEl.textContent = `${leftPct}%`;
		}

		// _updateWidgetSession: SESSION is PRIMARY — drives fluid fill, orb, and 10-step dynamic colors.
		_updateWidgetSession(usage) {
			if (!this.liquidCard || !this.liquidOrb) return;
			if (this.settings.showLiquidWidget === false) return;

			const session = usage?.five_hour || null;
			const sessionEl = this.liquidCard.querySelector('.cc-liquid-val--session');
			const fluidEl   = this.liquidCard.querySelector('.cc-liquid-fluid');
			const orbText   = this.liquidOrb.querySelector('.cc-orb-text');
			const bodyEl    = this.liquidCard.querySelector('.cc-liquid-card__body');

			// Show card vs orb
			_safeGet(['widgetMinimized'], (res) => {
				const min = !!res.widgetMinimized;
				this.liquidCard.classList.toggle('cc-hidden', min);
				this.liquidOrb.classList.toggle('cc-hidden', !min);
			});

			if (session && typeof session.utilization === 'number') {
				const leftSession = Math.max(0, Math.min(100, Math.round(100 - session.utilization)));

				// PRIMARY: fluid fill + orb + text
				if (fluidEl)   fluidEl.style.height = `${leftSession}%`;
				if (orbText)   orbText.textContent   = `${leftSession}%`;
				if (sessionEl) sessionEl.textContent = `${leftSession}%`;

				// ── 10-step dynamic color spectrum ────────────────────────────────
				// Each 10% band has its own color. Hue goes blue→green→yellow→orange→red.
				// Formula: hue = leftSession * 1.2  (0%→0=red, 100%→120=green)
				// We snap to bands of 10 for a clear step-change feel.
				const band      = Math.max(0, Math.floor(leftSession / 10)) * 10; // 0,10,20…100
				const hue       = Math.round(band * 1.2);   // 0→0 red, 100→120 green-blue
				const sat       = band <= 20 ? 92 : 80;
				const lit       = band <= 10 ? 44 : 52;
				const dynColor  = `hsl(${hue}, ${sat}%, ${lit}%)`;

				// Glow intensity increases as limit drops
				const glowAlpha = band <= 20 ? 0.45 : band <= 40 ? 0.30 : 0.18;
				const glowColor = `hsl(${hue}, ${sat}%, ${lit}%, ${glowAlpha})`;

				// Apply dynamic color to: wave fill, orb waves, session text, card glow
				['.cc-wave--back', '.cc-wave--front'].forEach(sel => {
					const el = this.liquidCard.querySelector(sel);
					if (el) el.style.background = dynColor;
				});
				this.liquidOrb.querySelector('.cc-orb-wave--1')?.style.setProperty('background', dynColor);
				this.liquidOrb.querySelector('.cc-orb-wave--2')?.style.setProperty('background', dynColor);

				if (sessionEl) sessionEl.style.color = dynColor;

				// Fluid background: gradient using same hue family
				if (fluidEl) {
					fluidEl.style.background = `linear-gradient(0deg,
						hsl(${hue}, ${sat}%, ${Math.max(30, lit - 8)}%, 0.85) 0%,
						hsl(${hue}, ${sat}%, ${lit}%, 0.97) 100%)`;
				}

				// Card & orb glow + border color
				this.liquidCard.style.boxShadow = `0 8px 32px ${glowColor}, 0 0 0 1px hsl(${hue}, ${sat}%, ${lit}%, 0.25)`;
				this.liquidOrb.style.boxShadow  = `0 4px 20px ${glowColor}, 0 0 0 1px hsl(${hue}, ${sat}%, ${lit}%, 0.30)`;

				// Critical blink at ≤10%: session text pulses red
				if (sessionEl) {
					if (band <= 10) {
						sessionEl.style.animation = 'cc-danger-blink 1s infinite alternate';
					} else {
						sessionEl.style.animation = '';
					}
				}

				// Legacy theme class for card body background tint
				const theme = band <= 10 ? 'cc-theme-danger' :
				              band <= 30 ? 'cc-theme-warn'   : 'cc-theme-safe';
				if (bodyEl) {
					bodyEl.classList.remove('cc-theme-safe', 'cc-theme-warn', 'cc-theme-danger');
					bodyEl.classList.add(theme);
				}
			} else {
				// No session data yet
				if (sessionEl) sessionEl.textContent = '--';
				if (orbText)   orbText.textContent   = '?';
				if (fluidEl)   fluidEl.style.height  = '100%';
			}
		}

		applySettingsVisibility() {
			if (this.sessionGroup) {
				this.sessionGroup.classList.toggle('cc-hidden', !this.settings.showSessionBar);
			}
			if (this.weeklyGroup) {
				this.weeklyGroup.classList.toggle('cc-hidden', !this.settings.showWeeklyBar);
			}
			if (this.usageLine) {
				const showAny = this.settings.showSessionBar || this.settings.showWeeklyBar;
				const hasAnyUsage = !!(this.lastUsage?.five_hour || this.lastUsage?.seven_day);
				this.usageLine.classList.toggle('cc-hidden', !(showAny && hasAnyUsage));

				const onlySession = this.settings.showSessionBar && !this.settings.showWeeklyBar;
				const onlyWeekly = !this.settings.showSessionBar && this.settings.showWeeklyBar;
				this.sessionGroup?.classList.toggle('cc-usageGroup--single', onlySession);
				this.weeklyGroup?.classList.toggle('cc-usageGroup--single', onlyWeekly);
			}
			if (this.liquidCard && this.liquidOrb) {
				const showWidget = this.settings.showLiquidWidget !== false;
				if (!showWidget) {
					this.liquidCard.classList.add('cc-hidden');
					this.liquidOrb.classList.add('cc-hidden');
				} else {
					_safeGet(['widgetMinimized'], (res) => {
						const min = !!res.widgetMinimized;
						this.liquidCard.classList.toggle('cc-hidden', min);
						this.liquidOrb.classList.toggle('cc-hidden', !min);
					});
				}
			}
		}

		setSettings(settings) {
			this.settings = settings;
			this.applySettingsVisibility();
			if (this.lastUsage) this.setUsage(this.lastUsage);
		}

		_observeTheme() {
			// Watch for theme changes (data-mode attribute on <html>)
			const observer = new MutationObserver(() => this.refreshProgressChrome());
			observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-mode'] });
		}

		_observeDom() {
			// Track pending reattach attempts independently
			let usageReattachPending = false;
			let headerReattachPending = false;

			this.domObserver = new MutationObserver(() => {
				const usageMissing = this.usageLine && !document.contains(this.usageLine);
				const headerMissing = !document.contains(this.headerContainer);

				if (usageMissing && !usageReattachPending) {
					usageReattachPending = true;
					CC.waitForElement(CC.DOM.MODEL_SELECTOR_DROPDOWN, 60000).then((el) => {
						usageReattachPending = false;
						if (el) this.attachUsageLine();
					});
				}

				if (headerMissing && !headerReattachPending) {
					headerReattachPending = true;
					CC.waitForElement(CC.DOM.CHAT_MENU_TRIGGER, 60000).then((el) => {
						headerReattachPending = false;
						if (el) this.attachHeader();
					});
				}
			});
			this.domObserver.observe(document.body, { childList: true, subtree: true });
		}

		_initUsageLine() {
			this.usageLine = document.createElement('div');
			this.usageLine.className =
				'text-muted text-[11px] cc-usageRow cc-hidden flex flex-row items-center gap-3 w-full';

			this.sessionUsageSpan = document.createElement('span');
			this.sessionUsageSpan.className = 'cc-usageText text-muted';

			this.sessionBar = document.createElement('div');
			this.sessionBar.className = 'cc-bar cc-bar--usage';
			this.sessionBarFill = document.createElement('div');
			this.sessionBarFill.className = 'cc-bar__fill';
			this.sessionMarker = document.createElement('div');
			this.sessionMarker.className = 'cc-bar__marker cc-hidden';
			this.sessionMarker.style.left = '0%';
			this.sessionBar.appendChild(this.sessionBarFill);
			this.sessionBar.appendChild(this.sessionMarker);

			this.weeklyUsageSpan = document.createElement('span');
			this.weeklyUsageSpan.className = 'cc-usageText text-muted';

			this.weeklyBar = document.createElement('div');
			this.weeklyBar.className = 'cc-bar cc-bar--usage';
			this.weeklyBarFill = document.createElement('div');
			this.weeklyBarFill.className = 'cc-bar__fill';
			this.weeklyMarker = document.createElement('div');
			this.weeklyMarker.className = 'cc-bar__marker cc-hidden';
			this.weeklyMarker.style.left = '0%';
			this.weeklyBar.appendChild(this.weeklyBarFill);
			this.weeklyBar.appendChild(this.weeklyMarker);

			this.sessionGroup = document.createElement('div');
			this.sessionGroup.className = 'cc-usageGroup';
			this.sessionGroup.appendChild(this.sessionUsageSpan);
			this.sessionGroup.appendChild(this.sessionBar);

			this.weeklyGroup = document.createElement('div');
			this.weeklyGroup.className = 'cc-usageGroup cc-usageGroup--weekly';
			this.weeklyGroup.appendChild(this.weeklyBar);
			this.weeklyGroup.appendChild(this.weeklyUsageSpan);

			this.usageLine.appendChild(this.sessionGroup);
			this.usageLine.appendChild(this.weeklyGroup);

			this.refreshProgressChrome();

			this.usageLine.addEventListener('click', async () => {
				if (!this.onUsageRefresh || this.refreshingUsage) return;
				this.refreshingUsage = true;
				this.usageLine.classList.add('cc-usageRow--dim');
				try {
					await this.onUsageRefresh();
				} finally {
					this.usageLine.classList.remove('cc-usageRow--dim');
					this.refreshingUsage = false;
				}
			});
		}

		_setupTooltips() {
			this.lengthTooltip = makeTooltip(
				"Token Count",
				"Approximate tokens in this chat (excludes system prompt). Compaction occurs as context fills.",
				"Scale: 200k max context limit"
			);
			setupTooltip(
				this.lengthGroup,
				this.lengthTooltip,
				{ topOffset: 8 }
			);

			this.cacheTooltip = makeTooltip(
				"Cache Status",
				"Messages sent while this timer is active are cached and cost up to 90% fewer tokens.",
				"Claude Cache Timer"
			);
			setupTooltip(
				this.cachedDisplay,
				this.cacheTooltip,
				{ topOffset: 8 }
			);

			this.sessionTooltip = makeTooltip(
				"Session Limit",
				"5-hour rolling usage window. The progress bar shows your consumption.",
				"Marker: Time elapsed in window"
			);
			setupTooltip(
				this.sessionGroup,
				this.sessionTooltip,
				{ topOffset: 8 }
			);

			this.weeklyTooltip = makeTooltip(
				"Weekly Limit",
				"7-day rolling usage window. The progress bar shows your consumption.",
				"Marker: Time elapsed in window"
			);
			setupTooltip(
				this.weeklyGroup,
				this.weeklyTooltip,
				{ topOffset: 8 }
			);
		}

		attach() {
			this.attachHeader();
			this.attachUsageLine();
			this.refreshProgressChrome();
		}

		attachHeader() {
			const anchor = document.querySelector(CC.DOM.CHAT_MENU_TRIGGER);
			if (!anchor) return;
			if (anchor.nextElementSibling !== this.headerContainer) {
				anchor.after(this.headerContainer);
			}
			this._renderHeader();
			this.refreshProgressChrome();
		}

		attachUsageLine() {
			if (!this.usageLine) return;
			const composer = document.querySelector(CC.DOM.MODEL_SELECTOR_DROPDOWN);
			if (!composer) return;
			if (composer.nextElementSibling !== this.usageLine) {
				composer.after(this.usageLine);
			}
			this.refreshProgressChrome();
		}

		setPendingCache(pending) {
			this.pendingCache = pending;
			if (this.cacheTimeSpan) {
				if (pending) {
					this.cacheTimeSpan.classList.remove('text-primary', 'font-semibold');
					this.cacheTimeSpan.style.opacity = '0.5';
				} else {
					this.cacheTimeSpan.classList.add('text-primary', 'font-semibold');
					this.cacheTimeSpan.style.opacity = '';
				}
			}
		}

		setConversationMetrics({ totalTokens, cachedUntil, model, compacted } = {}) {
			this.pendingCache = false;

			if (typeof totalTokens !== 'number') {
				this.lengthDisplay.textContent = '';
				this.cachedDisplay.textContent = '';
				this.lastCachedUntilMs = null;
				this.lastConversationTokens = null;
				this.lastModel = null;
				if (this.liquidCard) this.liquidCard.classList.add('cc-hidden');
				if (this.liquidOrb) this.liquidOrb.classList.add('cc-hidden');
				this._renderHeader();
				return;
			}

			this.lastConversationTokens = totalTokens;
			this.lastModel = model;
			if (this.projectedDrain) {
				this.projectedDrain.classList.add('cc-hidden');
				this.projectedDrain.style.height = '0%';
			}

			const spec = CC.getModelDetails(model);
			const pct = Math.max(0, Math.min(100, (totalTokens / spec.context) * 100));
			
			const leftPct = Math.max(0, Math.min(100, Math.round(100 - pct)));

			this._updateWidgetContext(totalTokens, model);


			const compactedText = compacted ? ' · compacted' : '';
			this.lengthDisplay.textContent = `~${totalTokens.toLocaleString()} tokens (${spec.name}${compactedText})`;

			if (compacted) {
				this.lengthDisplay.classList.add('cc-compacted');
			} else {
				this.lengthDisplay.classList.remove('cc-compacted');
			}

			// Mini bar (hide when full - context is definitely compacted by then)
			const isFull = pct >= 99.5;
			if (isFull) {
				this.lengthDisplay.style.opacity = '0.5';
				this.lengthBar = null;
				this.lengthGroup.replaceChildren(this.lengthDisplay);
				if (this.lengthTooltip) {
					this.lengthTooltip.innerHTML = `<div class="cc-tooltip__title">Token Count</div><div class="cc-tooltip__body">Approximate tokens (excludes system prompt). This count is invalid after compaction.</div>`;
				}
			} else {
				this.lengthDisplay.style.opacity = '';
				const bar = document.createElement('div');
				bar.className = 'cc-bar cc-bar--mini';
				this.lengthBar = bar;
				const fill = document.createElement('div');
				fill.className = 'cc-bar__fill';
				fill.style.width = `${pct}%`;
				bar.appendChild(fill);
				this.refreshProgressChrome();

				const barContainer = document.createElement('span');
				barContainer.className = 'inline-flex items-center';
				barContainer.appendChild(bar);

				this.lengthGroup.replaceChildren(this.lengthDisplay, document.createTextNode('\u00A0\u00A0'), barContainer);
			}

			// Update token length tooltip details
			if (this.lengthTooltip) {
				const bodyEl = this.lengthTooltip.querySelector('.cc-tooltip__body');
				const footerEl = this.lengthTooltip.querySelector('.cc-tooltip__footer');
				const compactionInfo = compacted ? `<br><br><span style="color: #d97706; font-weight: 600;">⚠️ Context Compacted:</span> Claude has condensed this conversation history to fit memory limits. Some older messages are no longer visible.` : '';
				if (bodyEl) {
					bodyEl.innerHTML = `Approximate tokens in this chat (excludes system prompt).<br>Compaction occurs as context fills.<br><br><b>Model:</b> ${spec.name}<br><b>Capacity:</b> ${spec.context.toLocaleString()} tokens${compactionInfo}`;
				}
				if (footerEl) {
					footerEl.textContent = `Limit: ${spec.context.toLocaleString()} tokens`;
				}
			}

			// Cache timer
			const now = Date.now();
			if (typeof cachedUntil === 'number' && cachedUntil > now) {
				this.lastCachedUntilMs = cachedUntil;
				const secondsLeft = Math.max(0, Math.ceil((cachedUntil - now) / 1000));
				this.cacheTimeSpan = Object.assign(document.createElement('span'), {
					className: 'cc-cacheTime text-primary font-semibold',
					textContent: formatSeconds(secondsLeft)
				});
				this.cachedDisplay.replaceChildren(document.createTextNode('cached for\u00A0'), this.cacheTimeSpan);
			} else {
				this.lastCachedUntilMs = null;
				this.cacheTimeSpan = null;
				this.cachedDisplay.textContent = '';
			}

			// Update cache tooltip dynamic cost estimation
			this.lastConversationTokens = totalTokens;
			this.lastModel = model; // needed for widget replay after deferred init
			const costCached = totalTokens * (spec.rateIn * 0.10 / 1000000); // 90% savings
			const costExpired = totalTokens * (spec.rateIn / 1000000);
			const diff = costExpired - costCached;

			if (this.cacheTooltip) {
				const bodyEl = this.cacheTooltip.querySelector('.cc-tooltip__body');
				if (bodyEl) {
					bodyEl.innerHTML = `Messages sent while the timer is active are cached and cost 90% fewer tokens.<br><br><b>Next Prompt Cost (${spec.name}):</b><br>• Cached: $${costCached.toFixed(4)}<br>• Expired: $${costExpired.toFixed(4)}<br><b>Replying now saves: ~$${diff.toFixed(3)}</b>`;
				}
			}

			this._renderHeader();
		}

		_renderHeader() {
			this.headerContainer.replaceChildren();

			const hasTokens = !!this.lengthDisplay.textContent;
			const hasCache = !!this.cachedDisplay.textContent;
			const hasSavings = this.savings > 0;

			if (!hasTokens) return;

			const children = [this.lengthGroup];

			if (hasCache) {
				const gap = this.lengthBar ? '\u00A0\u00A0' : '\u00A0';
				children.push(document.createTextNode(gap), this.cachedDisplay);
			}

			if (hasSavings) {
				children.push(document.createTextNode('\u00A0·\u00A0'), this.savingsDisplay);
			}

			this.headerDisplay.replaceChildren(...children);
			this.headerContainer.appendChild(this.headerDisplay);
		}

		setUsage(usage) {
			this.lastUsage = usage;
			this.refreshProgressChrome();
			const session = usage?.five_hour || null;
			const weekly = usage?.seven_day || null;

			// Show/hide based on settings visibility
			this.applySettingsVisibility();
			this._updateWidgetSession(usage);


			const warningThreshold = this.settings.warningThreshold ?? 90;

			if (session && typeof session.utilization === 'number') {
				const rawPct = session.utilization;
				const pct = Math.round(rawPct * 10) / 10;
				this.sessionResetMs = session.resets_at ? Date.parse(session.resets_at) : null;
				this.sessionWindowStartMs = this.sessionResetMs ? this.sessionResetMs - 5 * 60 * 60 * 1000 : null;

				// Estimate remaining messages
				let msgsLeftText = '';
				const customDelta = this.settings.customDelta;
				let deltaToUse = CC.CONST.DEFAULT_DELTA;
				if (customDelta && customDelta !== 'auto') {
					deltaToUse = parseFloat(customDelta) || CC.CONST.DEFAULT_DELTA;
				} else if (this.recentDeltas && this.recentDeltas.length > 0) {
					// Use average of recent deltas
					const sum = this.recentDeltas.reduce((a, b) => a + b, 0);
					deltaToUse = sum / this.recentDeltas.length;
				}

				if (rawPct < 100) {
					const left = Math.max(0, Math.floor((100 - rawPct) / deltaToUse));
					msgsLeftText = ` (~${left} left)`;
				} else {
					msgsLeftText = ` (0 left)`;
				}

				const resetText = this.sessionResetMs ? ` · resets in ${formatResetCountdown(this.sessionResetMs)}` : '';
				this.sessionUsageSpan.textContent = `Session: ${pct}%${msgsLeftText}${resetText}`;

				const width = Math.max(0, Math.min(100, rawPct));
				this.sessionBarFill.style.width = `${width}%`;
				this.sessionBarFill.classList.toggle('cc-warn', width >= warningThreshold);
				this.sessionBarFill.classList.toggle('cc-full', width >= 99.5);

				if (this.sessionTooltip) {
					const bodyEl = this.sessionTooltip.querySelector('.cc-tooltip__body');
					if (bodyEl) {
						const leftNum = rawPct < 100 ? Math.max(0, Math.floor((100 - rawPct) / deltaToUse)) : 0;
						bodyEl.textContent = `5-hour rolling usage window. The progress bar shows your consumption.\n\nEstimated remaining messages: ~${leftNum} (based on ${deltaToUse.toFixed(1)}% limit cost per message).`;
					}
				}
			} else {
				this.sessionUsageSpan.textContent = '';
				this.sessionBarFill.style.width = '0%';
				this.sessionBarFill.classList.remove('cc-warn', 'cc-full');
				this.sessionResetMs = null;
				this.sessionWindowStartMs = null;
			}

			const hasWeekly = weekly && typeof weekly.utilization === 'number';

			if (hasWeekly) {
				const rawPct = weekly.utilization;
				const pct = Math.round(rawPct * 10) / 10;
				this.weeklyResetMs = weekly.resets_at ? Date.parse(weekly.resets_at) : null;
				this.weeklyWindowStartMs = this.weeklyResetMs ? this.weeklyResetMs - 7 * 24 * 60 * 60 * 1000 : null;
				const resetText = this.weeklyResetMs ? ` · resets in ${formatResetCountdown(this.weeklyResetMs)}` : '';
				this.weeklyUsageSpan.textContent = `Weekly: ${pct}%${resetText}`;

				const width = Math.max(0, Math.min(100, rawPct));
				this.weeklyBarFill.style.width = `${width}%`;
				this.weeklyBarFill.classList.toggle('cc-warn', width >= warningThreshold);
				this.weeklyBarFill.classList.toggle('cc-full', width >= 99.5);

				if (this.weeklyTooltip) {
					const bodyEl = this.weeklyTooltip.querySelector('.cc-tooltip__body');
					if (bodyEl) {
						bodyEl.textContent = `7-day rolling usage window. The progress bar shows your consumption.\n\nCurrent Weekly utilization is at ${pct}%.`;
					}
				}
			} else {
				this.weeklyResetMs = null;
				this.weeklyWindowStartMs = null;
				this.weeklyBarFill.classList.remove('cc-warn', 'cc-full');
			}

			this._updateMarkers();
		}

		_updateMarkers() {
			const now = Date.now();

			if (this.sessionMarker && this.sessionWindowStartMs && this.sessionResetMs) {
				const total = this.sessionResetMs - this.sessionWindowStartMs;
				const elapsed = Math.max(0, Math.min(total, now - this.sessionWindowStartMs));
				const ratio = total > 0 ? elapsed / total : 0;
				const pct = Math.max(0, Math.min(100, ratio * 100));
				this.sessionMarker.classList.remove('cc-hidden');
				this.sessionMarker.style.left = `${pct}%`;
			} else if (this.sessionMarker) {
				this.sessionMarker.classList.add('cc-hidden');
			}

			if (this.weeklyMarker && this.weeklyWindowStartMs && this.weeklyResetMs) {
				const total = this.weeklyResetMs - this.weeklyWindowStartMs;
				const elapsed = Math.max(0, Math.min(total, now - this.weeklyWindowStartMs));
				const ratio = total > 0 ? elapsed / total : 0;
				const pct = Math.max(0, Math.min(100, ratio * 100));
				this.weeklyMarker.classList.remove('cc-hidden');
				this.weeklyMarker.style.left = `${pct}%`;
			} else if (this.weeklyMarker) {
				this.weeklyMarker.classList.add('cc-hidden');
			}
		}

		tick() {
			// Cache countdown
			const now = Date.now();
			if (this.lastCachedUntilMs && this.lastCachedUntilMs > now) {
				const secondsLeft = Math.max(0, Math.ceil((this.lastCachedUntilMs - now) / 1000));
				if (this.cacheTimeSpan) {
					this.cacheTimeSpan.textContent = formatSeconds(secondsLeft);
					
					// Cache Expiry Nudge
					if (secondsLeft <= 30) {
						this.cacheTimeSpan.classList.add('cc-cache-expiring');
					} else {
						this.cacheTimeSpan.classList.remove('cc-cache-expiring');
					}
				}
			} else if (this.lastCachedUntilMs && this.lastCachedUntilMs <= now) {
				this.lastCachedUntilMs = null;
				this.cacheTimeSpan = null;
				this.pendingCache = false;
				this.cachedDisplay.textContent = '';
				this._renderHeader();
			}

			// Reset countdown text + time markers
			if (this.sessionResetMs && this.sessionUsageSpan?.textContent) {
				const idx = this.sessionUsageSpan.textContent.indexOf('· resets in');
				if (idx !== -1) {
					const prefix = this.sessionUsageSpan.textContent.slice(0, idx + '· resets in '.length);
					this.sessionUsageSpan.textContent = `${prefix}${formatResetCountdown(this.sessionResetMs)}`;
				}
			}

			if (this.weeklyResetMs && this.weeklyUsageSpan?.textContent) {
				const idx = this.weeklyUsageSpan.textContent.indexOf('· resets in');
				if (idx !== -1) {
					const prefix = this.weeklyUsageSpan.textContent.slice(0, idx + '· resets in '.length);
					this.weeklyUsageSpan.textContent = `${prefix}${formatResetCountdown(this.weeklyResetMs)}`;
				}
			}

			this._updateMarkers();
		}

		_setupInputListener() {
			document.addEventListener('input', (e) => {
				const textbox = e.target.closest('[contenteditable="true"]') || e.target.closest('textarea');
				if (!textbox) return;
				
				// Only target Claude's prompt textbox
				if (!textbox.closest('[data-cds="ChatComposer"]')) return;
				
				const text = textbox.innerText || textbox.value || '';
				this.updatePredictiveUsage(text);
			});
		}

		updatePredictiveUsage(text) {
			if (!this.liquidCard || typeof this.lastConversationTokens !== 'number') return;
			if (!this.projectedDrain) return;
			
			const typedTokens = CC.tokens.countTokens ? CC.tokens.countTokens(text) : 0;
			const totalTokens = this.lastConversationTokens;
			const spec = CC.getModelDetails(this.lastModel);
			
			const currentPct = (totalTokens / spec.context) * 100;
			const projectedPct = ((totalTokens + typedTokens) / spec.context) * 100;
			
			const currentLeft = Math.max(0, Math.min(100, Math.round(100 - currentPct)));
			const projectedLeft = Math.max(0, Math.min(100, Math.round(100 - projectedPct)));
			
			if (projectedLeft < currentLeft && typedTokens > 0) {
				this.projectedDrain.style.bottom = `${projectedLeft}%`;
				this.projectedDrain.style.height = `${currentLeft - projectedLeft}%`;
				this.projectedDrain.classList.remove('cc-hidden');
			} else {
				this.projectedDrain.classList.add('cc-hidden');
				this.projectedDrain.style.height = '0%';
			}
		}
	}

	CC.ui = {
		CounterUI
	};
})();
