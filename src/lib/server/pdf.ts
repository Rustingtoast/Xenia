// Minimal, dependency-free PDF writer: an A4 landscape table with a styled title/header, zebra rows,
// wrapped text and automatic page breaks. Uses the built-in Helvetica fonts (WinAnsiEncoding) and
// Flate-compressed content streams.
import { deflateSync } from 'node:zlib';

export type PdfColumn = {
	header: string;
	/** Relative column width (weights are scaled to fill the table width). */
	weight: number;
};

export type PdfSheet = {
	title: string;
	columns: PdfColumn[];
	/** All cells as plain text; line breaks are kept, long text wraps inside its column. */
	rows: string[][];
};

const PAGE_WIDTH = 841.89; // A4 landscape, points
const PAGE_HEIGHT = 595.28;
const MARGIN_X = 32;
const MARGIN_TOP = 34;
const MARGIN_BOTTOM = 34;
const TITLE_SIZE = 16;
const TITLE_TOP_GAP = 26;
const HEADER_SIZE = 8.5;
const HEADER_HEIGHT = 22;
const BODY_SIZE = 8.5;
const LINE_HEIGHT = 10.5;
const CELL_PAD_X = 4;
const CELL_PAD_Y = 4;
const MIN_ROW_HEIGHT = 18;
const TABLE_WIDTH = PAGE_WIDTH - MARGIN_X * 2;
const TABLE_TOP = PAGE_HEIGHT - MARGIN_TOP - TITLE_TOP_GAP;
const PAGE_BOTTOM_LIMIT = MARGIN_BOTTOM + 10;

const COLORS = {
	headerFill: '0.11 0.27 0.40',
	zebraFill: '0.95 0.97 0.98',
	white: '1 1 1',
	text: '0.10 0.12 0.15',
	muted: '0.42 0.46 0.50',
	border: '0.78 0.81 0.85'
};

// Windows-1252 characters above Latin-1 (0x80–0x9F). Everything else outside Latin-1 becomes "?".
const WIN_ANSI_EXTRA: Record<string, number> = {
	'€': 0x80,
	'‚': 0x82,
	'ƒ': 0x83,
	'„': 0x84,
	'…': 0x85,
	'†': 0x86,
	'‡': 0x87,
	'ˆ': 0x88,
	'‰': 0x89,
	'Š': 0x8a,
	'‹': 0x8b,
	'Œ': 0x8c,
	'Ž': 0x8e,
	'‘': 0x91,
	'’': 0x92,
	'“': 0x93,
	'”': 0x94,
	'•': 0x95,
	'–': 0x96,
	'—': 0x97,
	'˜': 0x98,
	'™': 0x99,
	'š': 0x9a,
	'›': 0x9b,
	'œ': 0x9c,
	'ž': 0x9e,
	'Ÿ': 0x9f
};

// Helvetica AFM character widths (per 1000 em) for ASCII; other printable characters use 556.
const ASCII_WIDTHS = [
	278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556,
	556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556,
	833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500,
	556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500,
	334, 260, 334, 584
];

/** Windows-1252 byte codes for a string (so Helvetica/WinAnsiEncoding can draw it). */
function winAnsiBytes(text: string): number[] {
	const bytes: number[] = [];
	for (const char of text.replace(/\r\n?/g, '\n')) {
		if (char === '\n' || char === '\t') {
			bytes.push(0x20);
			continue;
		}
		const code = char.codePointAt(0)!;
		if (code >= 0x20 && code <= 0x7e) bytes.push(code);
		else if (code >= 0xa0 && code <= 0xff) bytes.push(code);
		else bytes.push(WIN_ANSI_EXTRA[char] ?? 0x3f); // '?'
	}
	return bytes;
}

function charWidth(code: number): number {
	if (code >= 0x20 && code <= 0x7e) return ASCII_WIDTHS[code - 0x20];
	return 556;
}

function textWidth(text: string, size: number, bold = false): number {
	const scale = bold ? 1.08 : 1;
	let width = 0;
	for (const code of winAnsiBytes(text)) width += charWidth(code);
	return (width / 1000) * size * scale;
}

/** A PDF literal string with bytes escaped: non-ASCII WinAnsi codes are written as octal escapes. */
function pdfLiteral(text: string): string {
	let out = '(';
	for (const code of winAnsiBytes(text)) {
		if (code === 0x28 || code === 0x29 || code === 0x5c) out += `\\${String.fromCharCode(code)}`;
		else if (code >= 0x20 && code <= 0x7e) out += String.fromCharCode(code);
		else out += `\\${code.toString(8).padStart(3, '0')}`;
	}
	return `${out})`;
}

function wrapText(text: string, maxWidth: number, size: number, bold = false): string[] {
	const lines: string[] = [];
	const paragraphs = text.replace(/\r\n?/g, '\n').split('\n');
	for (const paragraph of paragraphs) {
		const words = paragraph.trim() === '' ? [] : paragraph.trim().split(/\s+/);
		if (words.length === 0) {
			lines.push('');
			continue;
		}
		let line = '';
		for (const word of words) {
			const candidate = line ? `${line} ${word}` : word;
			if (textWidth(candidate, size, bold) <= maxWidth) {
				line = candidate;
				continue;
			}
			if (line) {
				lines.push(line);
				line = '';
			}
			if (textWidth(word, size, bold) <= maxWidth) {
				line = word;
				continue;
			}
			let chunk = '';
			for (const char of word) {
				if (chunk && textWidth(chunk + char, size, bold) > maxWidth) {
					lines.push(chunk);
					chunk = char;
				} else {
					chunk += char;
				}
			}
			line = chunk;
		}
		if (line) lines.push(line);
	}
	return lines.length > 0 ? lines : [''];
}

function rect(x: number, y: number, w: number, h: number, fill: string): string {
	return `q ${fill} rg ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f Q`;
}

function line(x1: number, y1: number, x2: number, y2: number, color: string, width = 0.5): string {
	return `q ${color} RG ${width} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S Q`;
}

function text(x: number, y: number, value: string, size: number, bold: boolean, color: string): string {
	return `BT /${bold ? 'F2' : 'F1'} ${size} Tf ${color} rg 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm ${pdfLiteral(value)} Tj ET`;
}

function pageObjects(contentStreams: string[]): Uint8Array {
	const count = contentStreams.length;
	const objects = new Map<number, Buffer>();
	const ascii = (value: string) => Buffer.from(value, 'latin1');
	const pageIds = contentStreams.map((_, index) => `${5 + index * 2} 0 R`).join(' ');

	objects.set(1, ascii('<< /Type /Catalog /Pages 2 0 R >>'));
	objects.set(2, ascii(`<< /Type /Pages /Kids [${pageIds}] /Count ${count} >>`));
	objects.set(3, ascii('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'));
	objects.set(4, ascii('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'));
	contentStreams.forEach((content, index) => {
		const pageId = 5 + index * 2;
		const contentId = pageId + 1;
		objects.set(
			pageId,
			ascii(
				`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`
			)
		);
		const compressed = deflateSync(Buffer.from(content, 'latin1'));
		objects.set(
			contentId,
			Buffer.concat([
				ascii(`<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n`),
				compressed,
				ascii('\nendstream')
			])
		);
	});

	const maxObject = Math.max(...objects.keys());
	const chunks: Buffer[] = [];
	const offsets = new Map<number, number>();
	let length = 0;
	const append = (chunk: Buffer) => {
		chunks.push(chunk);
		length += chunk.length;
	};
	append(Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1'));
	for (let id = 1; id <= maxObject; id++) {
		const body = objects.get(id);
		if (!body) throw new Error(`Missing PDF object ${id}`);
		offsets.set(id, length);
		append(ascii(`${id} 0 obj\n`));
		append(body);
		append(ascii('\nendobj\n'));
	}
	const xrefOffset = length;
	let xref = `xref\n0 ${maxObject + 1}\n0000000000 65535 f \n`;
	for (let id = 1; id <= maxObject; id++) {
		xref += `${String(offsets.get(id)!).padStart(10, '0')} 00000 n \n`;
	}
	append(ascii(xref));
	append(ascii(`trailer\n<< /Size ${maxObject + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`));
	return Buffer.concat(chunks);
}

export function createPdf(sheet: PdfSheet, options: { footer?: boolean } = {}): Uint8Array {
	const totalWeight = sheet.columns.reduce((sum, column) => sum + column.weight, 0) || 1;
	const widths = sheet.columns.map((column) => (column.weight / totalWeight) * TABLE_WIDTH);
	const xs: number[] = [];
	let cursorX = MARGIN_X;
	for (const width of widths) {
		xs.push(cursorX);
		cursorX += width;
	}

	const pages: string[] = [];
	let ops: string[] = [];
	let cursorTop = TABLE_TOP - HEADER_HEIGHT;

	function drawTitleAndHeader() {
		ops.push(text(MARGIN_X, PAGE_HEIGHT - MARGIN_TOP - 13, sheet.title, TITLE_SIZE, true, COLORS.text));
		const headerBottom = TABLE_TOP - HEADER_HEIGHT;
		ops.push(rect(MARGIN_X, headerBottom, TABLE_WIDTH, HEADER_HEIGHT, COLORS.headerFill));
		const baseline = TABLE_TOP - (HEADER_HEIGHT - HEADER_SIZE) / 2 - HEADER_SIZE * 0.72;
		sheet.columns.forEach((column, index) => {
			const lines = wrapText(column.header, widths[index] - CELL_PAD_X * 2, HEADER_SIZE, true);
			ops.push(text(xs[index] + CELL_PAD_X, baseline, lines[0], HEADER_SIZE, true, COLORS.white));
		});
		ops.push(line(MARGIN_X, headerBottom, MARGIN_X + TABLE_WIDTH, headerBottom, COLORS.border));
		cursorTop = headerBottom;
	}

	function startPage() {
		ops = [];
		drawTitleAndHeader();
	}

	function finishPage() {
		pages.push(ops.join('\n'));
		ops = [];
	}

	startPage();
	sheet.rows.forEach((row, rowIndex) => {
		const cells = sheet.columns.map((_, index) =>
			wrapText(row[index] ?? '', widths[index] - CELL_PAD_X * 2, BODY_SIZE)
		);
		const lineCount = Math.max(1, ...cells.map((lines) => lines.length));
		const rowHeight = Math.max(MIN_ROW_HEIGHT, lineCount * LINE_HEIGHT + CELL_PAD_Y * 2);
		if (cursorTop - rowHeight < PAGE_BOTTOM_LIMIT) {
			finishPage();
			startPage();
		}

		const rowBottom = cursorTop - rowHeight;
		if (rowIndex % 2 === 1) {
			ops.push(rect(MARGIN_X, rowBottom, TABLE_WIDTH, rowHeight, COLORS.zebraFill));
		}
		cells.forEach((lines, columnIndex) => {
			const x = xs[columnIndex] + CELL_PAD_X;
			lines.forEach((lineText, lineIndex) => {
				if (!lineText) return;
				const baseline = cursorTop - CELL_PAD_Y - BODY_SIZE * 0.8 - lineIndex * LINE_HEIGHT;
				ops.push(text(x, baseline, lineText, BODY_SIZE, false, COLORS.text));
			});
		});
		// Row bottom and column separators.
		ops.push(line(MARGIN_X, rowBottom, MARGIN_X + TABLE_WIDTH, rowBottom, COLORS.border, 0.35));
		for (let index = 1; index < xs.length; index++) {
			ops.push(line(xs[index], cursorTop, xs[index], rowBottom, COLORS.border, 0.35));
		}
		ops.push(line(MARGIN_X, cursorTop, MARGIN_X, rowBottom, COLORS.border, 0.35));
		ops.push(line(MARGIN_X + TABLE_WIDTH, cursorTop, MARGIN_X + TABLE_WIDTH, rowBottom, COLORS.border, 0.35));
		cursorTop = rowBottom;
	});
	finishPage();

	if (options.footer !== false) {
		const total = pages.length;
		for (let index = 0; index < total; index++) {
			const label = `${index + 1} / ${total}`;
			const width = textWidth(label, 8);
			pages[index] += `\n${text(PAGE_WIDTH - MARGIN_X - width, 20, label, 8, false, COLORS.muted)}`;
		}
	}

	return pageObjects(pages);
}
