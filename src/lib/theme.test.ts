import { expect, test } from 'bun:test';
import {
	Appearance,
	ColorScheme,
	Theme,
	isAppearance,
	isColorScheme,
	isTheme,
	resolveColorScheme,
	themeAttribute,
	themeName
} from './theme.js';

test('isTheme recognizes only the two themes', () => {
	expect(isTheme(Theme.Light)).toBe(true);
	expect(isTheme(Theme.Dark)).toBe(true);
	expect(isTheme('light')).toBe(true);
	expect(isTheme('dark')).toBe(true);
	expect(isTheme('system')).toBe(false);
	expect(isTheme(null)).toBe(false);
	expect(isTheme(undefined)).toBe(false);
});

test('isAppearance recognizes system, light and dark', () => {
	expect(isAppearance(Appearance.System)).toBe(true);
	expect(isAppearance(Appearance.Light)).toBe(true);
	expect(isAppearance(Appearance.Dark)).toBe(true);
	expect(isAppearance('system')).toBe(true);
	expect(isAppearance('nord')).toBe(false);
	expect(isAppearance(null)).toBe(false);
});

test('isColorScheme recognizes the five offered schemes', () => {
	expect(isColorScheme(ColorScheme.Default)).toBe(true);
	expect(isColorScheme(ColorScheme.Nord)).toBe(true);
	expect(isColorScheme(ColorScheme.Dracula)).toBe(true);
	expect(isColorScheme(ColorScheme.Cupcake)).toBe(true);
	expect(isColorScheme(ColorScheme.Sunset)).toBe(true);
	expect(isColorScheme('default')).toBe(true);
	expect(isColorScheme('unknown')).toBe(false);
	expect(isColorScheme(null)).toBe(false);
});

test('resolveColorScheme falls back to Default for unknown values', () => {
	expect(resolveColorScheme('nord')).toBe(ColorScheme.Nord);
	expect(resolveColorScheme(null)).toBe(ColorScheme.Default);
	expect(resolveColorScheme('unknown')).toBe(ColorScheme.Default);
});

test('every colour scheme names a distinct light and dark daisyUI theme', () => {
	const names = new Set<string>();
	for (const scheme of Object.values(ColorScheme)) {
		const light = themeName(scheme, Theme.Light);
		const dark = themeName(scheme, Theme.Dark);
		expect(light).not.toBe(dark);
		expect(names.has(light)).toBe(false);
		expect(names.has(dark)).toBe(false);
		names.add(light);
		names.add(dark);
	}

	expect(themeName(ColorScheme.Default, Theme.Light)).toBe('light');
	expect(themeName(ColorScheme.Default, Theme.Dark)).toBe('dark');
	expect(themeName(ColorScheme.Nord, Theme.Light)).toBe('nord');
	expect(themeName(ColorScheme.Nord, Theme.Dark)).toBe('nord-dark');
	expect(themeName(ColorScheme.Dracula, Theme.Light)).toBe('dracula-light');
	expect(themeName(ColorScheme.Dracula, Theme.Dark)).toBe('dracula');
	expect(themeName(ColorScheme.Cupcake, Theme.Light)).toBe('cupcake');
	expect(themeName(ColorScheme.Cupcake, Theme.Dark)).toBe('cupcake-dark');
	expect(themeName(ColorScheme.Sunset, Theme.Light)).toBe('sunset-light');
	expect(themeName(ColorScheme.Sunset, Theme.Dark)).toBe('sunset');
});

test('themeAttribute leaves the default scheme on the system until a mode is picked', () => {
	expect(themeAttribute(ColorScheme.Default, null, Theme.Light)).toBeNull();
	expect(themeAttribute(ColorScheme.Default, null, Theme.Dark)).toBeNull();
	expect(themeAttribute(ColorScheme.Default, Theme.Light, Theme.Dark)).toBe('light');
	expect(themeAttribute(ColorScheme.Default, Theme.Dark, Theme.Light)).toBe('dark');
});

test('themeAttribute resolves a custom scheme to its light or dark variant', () => {
	expect(themeAttribute(ColorScheme.Nord, null, Theme.Light)).toBe('nord');
	expect(themeAttribute(ColorScheme.Nord, null, Theme.Dark)).toBe('nord-dark');
	expect(themeAttribute(ColorScheme.Nord, Theme.Light, Theme.Dark)).toBe('nord');
	expect(themeAttribute(ColorScheme.Dracula, null, Theme.Light)).toBe('dracula-light');
	expect(themeAttribute(ColorScheme.Dracula, Theme.Dark, Theme.Light)).toBe('dracula');
});
