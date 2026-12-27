import { expect, test } from 'bun:test';
import { EXPORT_FORMAT_LABELS, ExportFormat, isExportFormat } from './export.js';

test('EXPORT_FORMAT_LABELS names every format', () => {
	expect(EXPORT_FORMAT_LABELS).toEqual({
		[ExportFormat.Excel]: 'Excel (.xlsx)',
		[ExportFormat.Csv]: 'CSV (.csv)',
		[ExportFormat.Pdf]: 'PDF (.pdf)'
	});
});

test('isExportFormat accepts only the three extensions', () => {
	expect(isExportFormat('xlsx')).toBe(true);
	expect(isExportFormat('csv')).toBe(true);
	expect(isExportFormat('pdf')).toBe(true);
	expect(isExportFormat('exe')).toBe(false);
	expect(isExportFormat(123)).toBe(false);
	expect(isExportFormat({})).toBe(false);
	expect(isExportFormat(undefined)).toBe(false);
});
