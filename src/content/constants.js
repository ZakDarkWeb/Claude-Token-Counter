(() => {
	'use strict';

	const CC = (globalThis.ClaudeCounter = globalThis.ClaudeCounter || {});

	CC.DOM = Object.freeze({
		CHAT_MENU_TRIGGER: '[data-testid="chat-title-split"]',
		MODEL_SELECTOR_DROPDOWN: '[data-cds="ChatComposer"]',
		CHAT_PROJECT_WRAPPER: '.chat-project-wrapper',
		BRIDGE_SCRIPT_ID: 'cc-bridge-script'
	});

	CC.CONST = Object.freeze({
		DEFAULT_SETTINGS: Object.freeze({
			warningThreshold: 90,
			customDelta: 'auto',
			showSessionBar: true,
			showWeeklyBar: true,
			showLiquidWidget: true
		}),
		DEFAULT_DELTA: 2.5,
		CONTEXT_LIMIT_TOKENS: 200000,
		CACHE_WINDOW_MS: 5 * 60 * 1000
	});

	CC.MODELS = Object.freeze({
		'claude-3-5-sonnet': { name: 'Claude 3.5 Sonnet', context: 200000, rateIn: 3.00, rateOut: 15.00 },
		'claude-3-7-sonnet': { name: 'Claude 3.7 Sonnet', context: 200000, rateIn: 3.00, rateOut: 15.00 },
		'claude-3-5-haiku': { name: 'Claude 3.5 Haiku', context: 200000, rateIn: 0.80, rateOut: 4.00 },
		'claude-3-opus': { name: 'Claude 3 Opus', context: 200000, rateIn: 15.00, rateOut: 75.00 }
	});

	CC.getModelDetails = (modelId) => {
		if (!modelId) return CC.MODELS['claude-3-5-sonnet'];
		const clean = modelId.toLowerCase();
		if (clean.includes('opus')) return CC.MODELS['claude-3-opus'];
		if (clean.includes('haiku')) return CC.MODELS['claude-3-5-haiku'];
		if (clean.includes('3-7-sonnet')) return CC.MODELS['claude-3-7-sonnet'];
		return CC.MODELS['claude-3-5-sonnet'];
	};

	CC.COLORS = Object.freeze({
		PROGRESS_FILL_DARK: '#2c84db',
		PROGRESS_FILL_LIGHT: '#5aa6ff',
		PROGRESS_OUTLINE_DARK: '#787877',
		PROGRESS_OUTLINE_LIGHT: '#bfbfbf',
		PROGRESS_MARKER_DARK: '#ffffff',
		PROGRESS_MARKER_LIGHT: '#111111',
		RED_WARNING: '#ce2029',
		BOLD_LIGHT: '#141413',
		BOLD_DARK: '#faf9f5'
	});
})();
