// Minimal, dependency-free .xlsx writer: one worksheet with inline strings, bold header row, column
// widths and wrapped cells. It creates the few OpenXML parts Excel/LibreOffice/Google Sheets need and
// packs them into a ZIP (deflate) file.
import { deflateRawSync } from 'node:zlib';

export type XlsxColumn = {
	header: string;
	/** Column width in characters (Excel's width unit). */
	width?: number;
	/** Wrap long text in the cell (descriptions with line breaks). */
	wrap?: boolean;
};

export type XlsxSheet = {
	name: string;
	columns: XlsxColumn[];
	rows: string[][];
};

const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

function cleanXmlText(value: string): string {
	// Normalize line endings (XML would turn a bare CR into LF anyway) and drop characters XML 1.0
	// doesn't allow, so pasted control characters or broken surrogates can't corrupt the workbook.
	return value
		.replace(/\r\n?/g, '\n')
		.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
		.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '');
}

function escapeXml(value: string): string {
	return cleanXmlText(value)
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&apos;');
}

function columnName(index: number): string {
	let name = '';
	let number = index + 1;
	while (number > 0) {
		const remainder = (number - 1) % 26;
		name = String.fromCharCode(65 + remainder) + name;
		number = Math.floor((number - 1) / 26);
	}
	return name;
}

function sheetXml(sheet: XlsxSheet): string {
	const columnCount = Math.max(1, sheet.columns.length);
	const rowCount = sheet.rows.length + 1;
	const lastCell = `${columnName(columnCount - 1)}${rowCount}`;

	const cols = sheet.columns
		.map((column, index) => {
			// Excel stores column widths in characters and accepts 1–255.
			const width = Math.min(255, Math.max(1, column.width ?? 20));
			return `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`;
		})
		.join('');

	function cellXml(ref: string, value: string, style: number): string {
		if (value === '') return `<c r="${ref}"${style ? ` s="${style}"` : ''}/>`;
		return `<c r="${ref}" t="inlineStr"${style ? ` s="${style}"` : ''}><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
	}

	const headerRow = `<row r="1" ht="20" customHeight="1">${sheet.columns
		.map((column, index) => cellXml(`${columnName(index)}1`, column.header, 1))
		.join('')}</row>`;
	const dataRows = sheet.rows
		.map((row, rowIndex) => {
			const number = rowIndex + 2;
			const cells = sheet.columns
				.map((column, columnIndex) =>
					// Style 2 wraps long text; style 3 aligns single-line values to the top of taller rows.
					cellXml(`${columnName(columnIndex)}${number}`, row[columnIndex] ?? '', column.wrap ? 2 : 3)
				)
				.join('');
			return `<row r="${number}">${cells}</row>`;
		})
		.join('');

	return (
		XML_HEADER +
		`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
		`<dimension ref="A1:${lastCell}"/>` +
		`<sheetViews><sheetView tabSelected="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
		`<sheetFormatPr defaultRowHeight="15"/>` +
		(cols ? `<cols>${cols}</cols>` : '') +
		`<sheetData>${headerRow}${dataRows}</sheetData>` +
		`</worksheet>`
	);
}

function stylesXml(): string {
	return (
		XML_HEADER +
		`<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
		`<fonts count="2">` +
		`<font><sz val="11"/><name val="Calibri"/></font>` +
		`<font><b/><sz val="11"/><name val="Calibri"/></font>` +
		`</fonts>` +
		`<fills count="3">` +
		`<fill><patternFill patternType="none"/></fill>` +
		`<fill><patternFill patternType="gray125"/></fill>` +
		`<fill><patternFill patternType="solid"><fgColor rgb="FFF2F2F2"/><bgColor indexed="64"/></patternFill></fill>` +
		`</fills>` +
		`<borders count="2">` +
		`<border><left/><right/><top/><bottom/><diagonal/></border>` +
		`<border><left/><right/><top/><bottom style="thin"><color rgb="FFD0D0D0"/></bottom><diagonal/></border>` +
		`</borders>` +
		`<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
		`<cellXfs count="4">` +
		`<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
		`<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>` +
		`<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>` +
		`<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top"/></xf>` +
		`</cellXfs>` +
		`<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
		`<dxfs count="0"/>` +
		`<tableStyles count="0" defaultTableStyle="TableStyleMedium9" defaultPivotStyle="PivotStyleLight16"/>` +
		`</styleSheet>`
	);
}

function workbookXml(sheetName: string): string {
	return (
		XML_HEADER +
		`<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
		`<sheets><sheet name="${escapeXml(sheetName)}" sheetId="1" r:id="rId1"/></sheets>` +
		`</workbook>`
	);
}

function contentTypesXml(): string {
	return (
		XML_HEADER +
		`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
		`<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
		`<Default Extension="xml" ContentType="application/xml"/>` +
		`<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
		`<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
		`<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
		`</Types>`
	);
}

function rootRelsXml(): string {
	return (
		XML_HEADER +
		`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
		`<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
		`</Relationships>`
	);
}

function workbookRelsXml(): string {
	return (
		XML_HEADER +
		`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
		`<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
		`<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
		`</Relationships>`
	);
}

const CRC_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let i = 0; i < 256; i++) {
		let value = i;
		for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
		table[i] = value >>> 0;
	}
	return table;
})();

function crc32(data: Uint8Array): number {
	let crc = 0xffffffff;
	for (let i = 0; i < data.length; i++) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
	return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date: Date): { time: number; date: number } {
	// DOS dates have 7 bits for the year: 1980–2107.
	const year = Math.min(2107, Math.max(1980, date.getFullYear()));
	return {
		time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
		date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()
	};
}

const ZIP32_LIMIT = 0xffffffff;

function createZip(files: { name: string; content: string }[], now: Date): Uint8Array {
	if (files.length > 0xffff) throw new Error('Workbook has too many parts for a standard XLSX file.');
	const { time, date } = dosDateTime(now);
	const localParts: Buffer[] = [];
	const centralParts: Buffer[] = [];
	let offset = 0;

	for (const file of files) {
		const name = Buffer.from(file.name, 'utf8');
		const raw = Buffer.from(file.content, 'utf8');
		const compressed = deflateRawSync(raw);
		if (raw.length > ZIP32_LIMIT || compressed.length > ZIP32_LIMIT) {
			throw new Error('Workbook is too large for a standard XLSX file.');
		}
		const crc = crc32(raw);
		const flags = 0x0800; // file names are UTF-8
		const method = 8; // deflate

		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(20, 4);
		local.writeUInt16LE(flags, 6);
		local.writeUInt16LE(method, 8);
		local.writeUInt16LE(time, 10);
		local.writeUInt16LE(date, 12);
		local.writeUInt32LE(crc, 14);
		local.writeUInt32LE(compressed.length, 18);
		local.writeUInt32LE(raw.length, 22);
		local.writeUInt16LE(name.length, 26);
		local.writeUInt16LE(0, 28);
		localParts.push(local, name, compressed);

		const central = Buffer.alloc(46);
		central.writeUInt32LE(0x02014b50, 0);
		central.writeUInt16LE(20, 4); // version made by
		central.writeUInt16LE(20, 6); // version needed
		central.writeUInt16LE(flags, 8);
		central.writeUInt16LE(method, 10);
		central.writeUInt16LE(time, 12);
		central.writeUInt16LE(date, 14);
		central.writeUInt32LE(crc, 16);
		central.writeUInt32LE(compressed.length, 20);
		central.writeUInt32LE(raw.length, 24);
		central.writeUInt16LE(name.length, 28);
		central.writeUInt16LE(0, 30); // extra
		central.writeUInt16LE(0, 32); // comment
		central.writeUInt16LE(0, 34); // disk number
		central.writeUInt16LE(0, 36); // internal attributes
		central.writeUInt32LE(0, 38); // external attributes
		if (offset > ZIP32_LIMIT) throw new Error('Workbook is too large for a standard XLSX file.');
		central.writeUInt32LE(offset, 42); // local header offset
		centralParts.push(central, name);

		offset += local.length + name.length + compressed.length;
	}

	const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
	if (centralSize > ZIP32_LIMIT || offset > ZIP32_LIMIT) {
		throw new Error('Workbook is too large for a standard XLSX file.');
	}
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(0, 4);
	end.writeUInt16LE(0, 6);
	end.writeUInt16LE(files.length, 8);
	end.writeUInt16LE(files.length, 10);
	end.writeUInt32LE(centralSize, 12);
	end.writeUInt32LE(offset, 16);
	end.writeUInt16LE(0, 20);

	return Buffer.concat([...localParts, ...centralParts, end]);
}

/** Builds a one-sheet .xlsx workbook. All cell values are written as text (phone numbers keep leading +/0). */
export function createXlsx(sheet: XlsxSheet, now = new Date()): Uint8Array {
	return createZip(
		[
			{ name: '[Content_Types].xml', content: contentTypesXml() },
			{ name: '_rels/.rels', content: rootRelsXml() },
			{ name: 'xl/workbook.xml', content: workbookXml(sheet.name) },
			{ name: 'xl/_rels/workbook.xml.rels', content: workbookRelsXml() },
			{ name: 'xl/styles.xml', content: stylesXml() },
			{ name: 'xl/worksheets/sheet1.xml', content: sheetXml(sheet) }
		],
		now
	);
}
