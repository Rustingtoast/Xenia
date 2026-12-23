/** File formats the phone book can be exported to. Values are the file extensions. */
export enum ExportFormat {
	Excel = 'xlsx',
	Csv = 'csv',
	Pdf = 'pdf'
}

// Product names and extensions: the same in every language, so not translated.
export const EXPORT_FORMAT_LABELS: Record<ExportFormat, string> = {
	[ExportFormat.Excel]: 'Excel (.xlsx)',
	[ExportFormat.Csv]: 'CSV (.csv)',
	[ExportFormat.Pdf]: 'PDF (.pdf)'
};

export function isExportFormat(value: unknown): value is ExportFormat {
	return typeof value === 'string' && Object.values(ExportFormat).includes(value as ExportFormat);
}
