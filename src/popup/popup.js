(() => {
	'use strict';

	// Default configurations
	const DEFAULT_SETTINGS = {
		warningThreshold: 90,
		customDelta: 'auto',
		showSessionBar: true,
		showWeeklyBar: true,
		showLiquidWidget: true
	};
	const DEFAULT_DELTA = 2.5;

	const MODELS = {
		'claude-3-5-sonnet': { name: 'Claude 3.5 Sonnet', context: 200000, rateIn: 3.00, rateOut: 15.00 },
		'claude-3-7-sonnet': { name: 'Claude 3.7 Sonnet', context: 200000, rateIn: 3.00, rateOut: 15.00 },
		'claude-3-5-haiku': { name: 'Claude 3.5 Haiku', context: 200000, rateIn: 0.80, rateOut: 4.00 },
		'claude-3-opus': { name: 'Claude 3 Opus', context: 200000, rateIn: 15.00, rateOut: 75.00 }
	};

	function getModelDetails(modelId) {
		if (!modelId) return MODELS['claude-3-5-sonnet'];
		const clean = modelId.toLowerCase();
		if (clean.includes('opus')) return MODELS['claude-3-opus'];
		if (clean.includes('haiku')) return MODELS['claude-3-5-haiku'];
		if (clean.includes('3-7-sonnet')) return MODELS['claude-3-7-sonnet'];
		return MODELS['claude-3-5-sonnet'];
	}

	// Elements
	const elDashboardView = document.getElementById('dashboard-view');
	const elSettingsView = document.getElementById('settings-view');
	const btnSettingsToggle = document.getElementById('settings-toggle');

	// Metrics elements
	const cardActiveChat = document.getElementById('active-chat-card');
	const msgNoChat = document.getElementById('no-chat-message');
	const elChatTokens = document.getElementById('chat-tokens');
	const elChatBarFill = document.getElementById('chat-bar-fill');
	const rowChatCacheTimer = document.getElementById('chat-cache-timer-row');
	const elChatCacheTime = document.getElementById('chat-cache-time');
	const badgeChatCached = document.getElementById('chat-cached-badge');
	const elChatCost = document.getElementById('chat-cost');
	const elChatSavings = document.getElementById('chat-savings');
	const elChatModel = document.getElementById('chat-model');
	const elChatCompacted = document.getElementById('chat-compacted-badge');

	// Session metrics
	const elSessionPct             = document.getElementById('session-pct');
	const elSessionRemainingMsgs   = document.getElementById('session-remaining-msgs');
	const elSessionBarFill         = document.getElementById('session-bar-fill');
	const elSessionResetTimer      = document.getElementById('session-reset-timer');
	const elSessionGaugeFill       = document.getElementById('session-gauge-fill'); // SVG ring

	// Weekly metrics
	const elWeeklyPct         = document.getElementById('weekly-pct');
	const elWeeklyBarFill     = document.getElementById('weekly-bar-fill');
	const elWeeklyStripFill   = document.getElementById('weekly-bar-fill'); // same el reused as strip
	const elWeeklyResetTimer  = document.getElementById('weekly-reset-timer');

	// Settings inputs
	const valWarningThreshold = document.getElementById('warning-threshold-val');
	const rangeWarningThreshold = document.getElementById('warning-threshold-range');
	const selectCustomDelta = document.getElementById('custom-delta-select');
	const toggleSessionBar = document.getElementById('toggle-session-bar');
	const toggleWeeklyBar = document.getElementById('toggle-weekly-bar');
	const toggleLiquidWidget = document.getElementById('toggle-liquid-widget');
	const btnResetDeltas = document.getElementById('reset-deltas-btn');
	const btnSaveSettings = document.getElementById('save-settings-btn');

	// Internal states
	let stateSettings = { ...DEFAULT_SETTINGS };
	let stateUsage = null;
	let stateActiveChat = null;
	let stateRecentDeltas = [];
	let stateSavings = 0;

	let sessionResetMs = null;
	let weeklyResetMs = null;
	let chatCachedUntilMs = null;

	// View Toggle
	btnSettingsToggle.addEventListener('click', () => {
		const isSettingsActive = !elSettingsView.classList.contains('hidden');
		if (isSettingsActive) {
			// Switch to dashboard
			elSettingsView.classList.add('hidden');
			elDashboardView.classList.remove('hidden');
			btnSettingsToggle.innerHTML = `
				<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
					<circle cx="12" cy="12" r="3"></circle>
					<path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
				</svg>
			`;
		} else {
			// Switch to settings
			elDashboardView.classList.add('hidden');
			elSettingsView.classList.remove('hidden');
			// Load current values
			loadSettingsUI();
			// Change icon to dashboard check/back icon
			btnSettingsToggle.innerHTML = `
				<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
					<line x1="18" y1="6" x2="6" y2="18"></line>
					<line x1="6" y1="6" x2="18" y2="18"></line>
				</svg>
			`;
		}
	});

	// Range label updater
	rangeWarningThreshold.addEventListener('input', () => {
		valWarningThreshold.textContent = `${rangeWarningThreshold.value}%`;
	});

	// Reset Auto-Learnt Deltas
	btnResetDeltas.addEventListener('click', async () => {
		if (confirm('Are you sure you want to clear your learnt message size history and total savings? This will reset calculations and savings back to zero.')) {
			await chrome.storage.local.remove(['recentDeltas', 'sessionSavings']);
			stateRecentDeltas = [];
			stateSavings = 0;
			btnResetDeltas.textContent = 'Cleared!';
			setTimeout(() => {
				btnResetDeltas.textContent = 'Reset Auto-Learnt Deltas & Savings';
			}, 2000);
			renderDashboard();
		}
	});

	// Save Settings
	btnSaveSettings.addEventListener('click', async () => {
		const newSettings = {
			warningThreshold: parseInt(rangeWarningThreshold.value, 10) || 90,
			customDelta: selectCustomDelta.value,
			showSessionBar: toggleSessionBar.checked,
			showWeeklyBar: toggleWeeklyBar.checked,
			showLiquidWidget: toggleLiquidWidget.checked
		};
		await chrome.storage.local.set({ settings: newSettings });
		stateSettings = newSettings;
		btnSaveSettings.textContent = 'Saved!';
		btnSaveSettings.style.backgroundColor = '#10b981';
		setTimeout(() => {
			btnSaveSettings.textContent = 'Save Settings';
			btnSaveSettings.style.backgroundColor = '';
			// Auto toggle view back
			btnSettingsToggle.click();
		}, 1000);
	});

	// Formatting utils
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

	// Load Settings from Storage and fill UI
	function loadSettingsUI() {
		rangeWarningThreshold.value = stateSettings.warningThreshold;
		valWarningThreshold.textContent = `${stateSettings.warningThreshold}%`;
		selectCustomDelta.value = stateSettings.customDelta;
		toggleSessionBar.checked = stateSettings.showSessionBar;
		toggleWeeklyBar.checked = stateSettings.showWeeklyBar;
		toggleLiquidWidget.checked = stateSettings.showLiquidWidget !== false;
	}

	// ── Helper: update SVG circular gauge ────────────────
	function updateGauge(leftPct) {
		if (!elSessionGaugeFill) return;
		const circumference = 314; // 2π × r=50
		const offset = circumference - (leftPct / 100) * circumference;
		elSessionGaugeFill.style.strokeDashoffset = offset;

		// Match the 10-step color spectrum from the liquid widget
		const band    = Math.max(0, Math.floor(leftPct / 10)) * 10;
		const hue     = Math.round(band * 1.2);
		const sat     = band <= 20 ? 92 : 80;
		const lit     = band <= 10 ? 44 : 52;
		const color   = `hsl(${hue}, ${sat}%, ${lit}%)`;
		elSessionGaugeFill.style.stroke = color;
		elSessionGaugeFill.style.filter = `drop-shadow(0 0 6px ${color})`;

		// Also color the gauge % text
		const gaugePct = document.querySelector('.gauge-pct');
		if (gaugePct) gaugePct.style.color = color;
	}

	// Render Dashboard View
	function renderDashboard() {
		const warningThreshold = stateSettings.warningThreshold || 90;

		// 1. Active Chat
		chatCachedUntilMs = stateActiveChat?.cachedUntil || null;
		const now = Date.now();
		const hasActiveChat = stateActiveChat && (now - stateActiveChat.updatedAt < 5 * 60 * 1000);
		if (hasActiveChat) {
			cardActiveChat.style.display = 'block';
			msgNoChat.style.display = 'none';

			const spec = getModelDetails(stateActiveChat.model);
			elChatModel.textContent = spec.name;

			if (stateActiveChat.compacted) {
				elChatCompacted.classList.remove('cc-hidden');
				elChatModel.style.color = 'var(--accent-warning)';
			} else {
				elChatCompacted.classList.add('cc-hidden');
				elChatModel.style.color = '';
			}

			const tokens = stateActiveChat.totalTokens;
			elChatTokens.textContent = tokens ? tokens.toLocaleString() : '--';
			
			const pct = tokens ? Math.max(0, Math.min(100, (tokens / spec.context) * 100)) : 0;
			elChatBarFill.style.width = `${pct}%`;
			elChatBarFill.classList.toggle('warn', pct >= warningThreshold);

			const isCached = chatCachedUntilMs && chatCachedUntilMs > now;
			if (tokens) {
				const rate = isCached ? (spec.rateIn * 0.10) : spec.rateIn;
				const cost = tokens * (rate / 1000000);
				elChatCost.textContent = `$${cost.toFixed(4)}${isCached ? ' (cached)' : ''}`;
			} else {
				elChatCost.textContent = '--';
			}

			elChatSavings.textContent = `$${stateSavings.toFixed(2)}`;

			if (isCached) {
				badgeChatCached.style.display = 'inline-block';
				rowChatCacheTimer.style.display = 'flex';
				const secondsLeft = Math.max(0, Math.ceil((chatCachedUntilMs - now) / 1000));
				elChatCacheTime.textContent = formatSeconds(secondsLeft);
			} else {
				badgeChatCached.style.display = 'none';
				rowChatCacheTimer.style.display = 'none';
			}
		} else {
			cardActiveChat.style.display = 'none';
			msgNoChat.style.display = 'block';
		}

		// 2. Session Usage — show REMAINING (not used)
		const session = stateUsage?.five_hour;
		if (session && typeof session.utilization === 'number') {
			const usedPct = Math.round(session.utilization * 10) / 10;
			const leftPct = Math.max(0, Math.min(100, Math.round(100 - usedPct)));

			// Show LEFT percentage in gauge hero (matches liquid widget)
			elSessionPct.textContent = `${leftPct}%`;
			updateGauge(leftPct);

			// Hidden legacy bar fill (used/consumed)
			elSessionBarFill.style.width = `${usedPct}%`;
			elSessionBarFill.classList.toggle('warn', usedPct >= warningThreshold);

			sessionResetMs = session.resets_at ? Date.parse(session.resets_at) : null;
			elSessionResetTimer.textContent = sessionResetMs ? formatResetCountdown(sessionResetMs) : '--';

			// Estimate remaining messages
			let deltaToUse = DEFAULT_DELTA;
			const customDelta = stateSettings.customDelta;
			if (customDelta && customDelta !== 'auto') {
				deltaToUse = parseFloat(customDelta) || DEFAULT_DELTA;
			} else if (stateRecentDeltas && stateRecentDeltas.length > 0) {
				const sum = stateRecentDeltas.reduce((a, b) => a + b, 0);
				deltaToUse = sum / stateRecentDeltas.length;
			}

			if (usedPct < 100) {
				const msgsLeft = Math.max(0, Math.floor(leftPct / deltaToUse));
				elSessionRemainingMsgs.textContent = `~${msgsLeft}`;
			} else {
				elSessionRemainingMsgs.textContent = '0';
			}
		} else {
			elSessionPct.textContent = '--';
			elSessionBarFill.style.width = '0%';
			elSessionResetTimer.textContent = '--';
			elSessionRemainingMsgs.textContent = '--';
			updateGauge(100);
			sessionResetMs = null;
		}

		// 3. Weekly Usage
		const weekly = stateUsage?.seven_day;
		if (weekly && typeof weekly.utilization === 'number') {
			const utilization = Math.round(weekly.utilization * 10) / 10;
			elWeeklyPct.textContent = `${utilization}%`;

			// Weekly strip fill (in the gauge hero)
			const stripFill = document.querySelector('.weekly-strip__fill');
			if (stripFill) stripFill.style.width = `${weekly.utilization}%`;

			elWeeklyBarFill.style.width = `${weekly.utilization}%`;
			weeklyResetMs = weekly.resets_at ? Date.parse(weekly.resets_at) : null;
			elWeeklyResetTimer.textContent = weeklyResetMs ? formatResetCountdown(weeklyResetMs) : '--';
		} else {
			elWeeklyPct.textContent = '0%';
			elWeeklyBarFill.style.width = '0%';
			elWeeklyResetTimer.textContent = '--';
			weeklyResetMs = null;
		}
	}

	// Load all data on start
	async function init() {
		try {
			const res = await chrome.storage.local.get(['settings', 'latestUsage', 'activeConversation', 'recentDeltas', 'sessionSavings']);
			stateSettings = res.settings || { ...DEFAULT_SETTINGS };
			stateUsage = res.latestUsage || null;
			stateActiveChat = res.activeConversation || null;
			stateRecentDeltas = res.recentDeltas || [];
			stateSavings = parseFloat(res.sessionSavings) || 0;
			
			renderDashboard();
		} catch (e) {
			console.error("Failed to load popup data", e);
		}
	}

	// Clock ticks for live timers
	function tick() {
		// Update session countdown
		if (sessionResetMs) {
			elSessionResetTimer.textContent = formatResetCountdown(sessionResetMs);
		}

		// Update weekly countdown
		if (weeklyResetMs) {
			elWeeklyResetTimer.textContent = formatResetCountdown(weeklyResetMs);
		}

		// Update active chat cache countdown
		if (chatCachedUntilMs) {
			const now = Date.now();
			if (chatCachedUntilMs > now) {
				const secondsLeft = Math.max(0, Math.ceil((chatCachedUntilMs - now) / 1000));
				elChatCacheTime.textContent = formatSeconds(secondsLeft);
			} else {
				// Timer expired
				chatCachedUntilMs = null;
				badgeChatCached.style.display = 'none';
				rowChatCacheTimer.style.display = 'none';
			}
		}
	}

	// Listen for background updates
	chrome.storage.onChanged.addListener((changes) => {
		if (changes.settings) {
			stateSettings = changes.settings.newValue || { ...DEFAULT_SETTINGS };
		}
		if (changes.latestUsage) {
			stateUsage = changes.latestUsage.newValue || null;
		}
		if (changes.activeConversation) {
			stateActiveChat = changes.activeConversation.newValue || null;
		}
		if (changes.recentDeltas) {
			stateRecentDeltas = changes.recentDeltas.newValue || [];
		}
		if (changes.sessionSavings) {
			stateSavings = parseFloat(changes.sessionSavings.newValue) || 0;
		}
		
		// Re-render if dashboard is visible
		if (elSettingsView.classList.contains('hidden')) {
			renderDashboard();
		}
	});

	// Fire initialization
	init();
	setInterval(tick, 1000);
})();
