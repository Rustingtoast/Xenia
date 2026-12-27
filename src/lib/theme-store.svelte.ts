// Browser-side appearance state (Svelte runes module). The top-bar sun/moon toggle and the Settings
// Appearance/Theme controls share this snapshot, so they stay in sync without a reload.
// Two independent choices are stored:
// - `theme`: 'light' or 'dark' (absent = follow the OS), kept from the old light/dark toggle.
// - `colorScheme`: the colour scheme (absent = default), which always has light and dark variants.
// The inline script in src/app.html reads both before first paint, so there is no flash.
import { Appearance, ColorScheme, Theme, isColorScheme, isTheme, themeAttribute } from './theme.js';

export const THEME_STORAGE_KEY = 'theme';
export const COLOR_SCHEME_STORAGE_KEY = 'colorScheme';

let mode = $state<Theme | null>(null);
let scheme = $state<ColorScheme>(ColorScheme.Default);
let system = $state<Theme>(Theme.Light);
let watching = false;

function systemTheme(): Theme {
	return matchMedia('(prefers-color-scheme: dark)').matches ? Theme.Dark : Theme.Light;
}

function readMode(): Theme | null {
	try {
		const saved = localStorage.getItem(THEME_STORAGE_KEY);
		return isTheme(saved) ? saved : null;
	} catch {
		return null;
	}
}

function readScheme(): ColorScheme {
	try {
		const saved = localStorage.getItem(COLOR_SCHEME_STORAGE_KEY);
		return isColorScheme(saved) ? saved : ColorScheme.Default;
	} catch {
		return ColorScheme.Default;
	}
}

function save(key: string, value: string | null): void {
	try {
		if (value === null) localStorage.removeItem(key);
		else localStorage.setItem(key, value);
	} catch {
		// Storage blocked (private mode, etc.): the choice still works for this page view.
	}
}

function apply(): void {
	const root = document.documentElement;
	const name = themeAttribute(scheme, mode, system);
	if (name === null) delete root.dataset.theme;
	else root.dataset.theme = name;
}

/** Reads the saved choices, applies them, and listens for OS and other-tab changes. Safe to call twice. */
export function initializeTheme(): void {
	if (watching || typeof window === 'undefined') return;
	watching = true;
	mode = readMode();
	scheme = readScheme();
	system = systemTheme();
	apply();

	const media = matchMedia('(prefers-color-scheme: dark)');
	media.addEventListener('change', () => {
		system = systemTheme();
		apply();
	});

	window.addEventListener('storage', (event) => {
		if (event.key !== THEME_STORAGE_KEY && event.key !== COLOR_SCHEME_STORAGE_KEY) return;
		mode = readMode();
		scheme = readScheme();
		apply();
	});
}

/** The Settings Appearance choice: System, Light or Dark. */
export function themePreference(): Appearance {
	if (mode === null) return Appearance.System;
	return mode === Theme.Dark ? Appearance.Dark : Appearance.Light;
}

/** The effective light/dark appearance (saved choice, or the OS when following the system). */
export function resolvedTheme(): Theme {
	return mode ?? system;
}

/** The selected colour scheme. */
export function colorScheme(): ColorScheme {
	return scheme;
}

export function setThemePreference(next: Appearance): void {
	mode = next === Appearance.System ? null : next === Appearance.Dark ? Theme.Dark : Theme.Light;
	save(THEME_STORAGE_KEY, mode);
	apply();
}

export function setColorScheme(next: ColorScheme): void {
	scheme = next;
	save(COLOR_SCHEME_STORAGE_KEY, next === ColorScheme.Default ? null : next);
	apply();
}

/** Flips light/dark, keeping the selected colour scheme. Returning to the OS mode clears the saved choice. */
export function toggleTheme(): void {
	const next = resolvedTheme() === Theme.Dark ? Theme.Light : Theme.Dark;
	setThemePreference(next === system ? Appearance.System : next === Theme.Dark ? Appearance.Dark : Appearance.Light);
}
