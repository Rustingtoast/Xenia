/** Light or dark appearance. The values are what's stored in localStorage and in <html data-theme>. */
export enum Theme {
	Light = 'light',
	Dark = 'dark'
}

/** The Appearance setting in Settings: a fixed light/dark mode, or follow the OS. */
export enum Appearance {
	System = 'system',
	Light = 'light',
	Dark = 'dark'
}

/**
 * Colour schemes offered in Settings. Every scheme has a light and a dark daisyUI theme;
 * light/dark is an independent choice (see themeName()).
 */
export enum ColorScheme {
	Default = 'default',
	Nord = 'nord',
	Dracula = 'dracula',
	Cupcake = 'cupcake',
	Sunset = 'sunset'
}

/** In the order the Settings theme menu lists them. */
export const COLOR_SCHEMES = [
	ColorScheme.Default,
	ColorScheme.Nord,
	ColorScheme.Dracula,
	ColorScheme.Cupcake,
	ColorScheme.Sunset
] as const;

export function isTheme(value: unknown): value is Theme {
	return value === Theme.Light || value === Theme.Dark;
}

export function isAppearance(value: unknown): value is Appearance {
	return value === Appearance.System || value === Appearance.Light || value === Appearance.Dark;
}

export function isColorScheme(value: unknown): value is ColorScheme {
	return typeof value === 'string' && (Object.values(ColorScheme) as string[]).includes(value);
}

/** A saved colour scheme, falling back to the default for missing or unknown values. */
export function resolveColorScheme(value: unknown): ColorScheme {
	return isColorScheme(value) ? value : ColorScheme.Default;
}

/** The daisyUI theme name for a colour scheme in light or dark mode. */
export function themeName(scheme: ColorScheme, theme: Theme): string {
	switch (scheme) {
		case ColorScheme.Nord:
			return theme === Theme.Dark ? 'nord-dark' : 'nord';
		case ColorScheme.Dracula:
			return theme === Theme.Dark ? 'dracula' : 'dracula-light';
		case ColorScheme.Cupcake:
			return theme === Theme.Dark ? 'cupcake-dark' : 'cupcake';
		case ColorScheme.Sunset:
			return theme === Theme.Dark ? 'sunset' : 'sunset-light';
		case ColorScheme.Default:
		default:
			return theme;
	}
}

/**
 * The value for <html data-theme>, or null to leave it unset.
 * For the default scheme with no saved mode, null lets daisyUI follow prefers-color-scheme in CSS;
 * custom schemes always set one of their two variants.
 */
export function themeAttribute(scheme: ColorScheme, mode: Theme | null, systemTheme: Theme): string | null {
	if (scheme === ColorScheme.Default) return mode;
	return themeName(scheme, mode ?? systemTheme);
}
