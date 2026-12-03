import { readFile } from 'node:fs/promises';
import * as XLSX from '@stackline/xlsx';
import { describe, expect, it } from 'vitest';
import {
  buildMeipingReviewPlan,
  buildMeipingSourceCountDecisions,
} from '../src/migration/meiping-import-readiness.js';
import { buildMeipingPreflight } from '../src/migration/meiping-preflight.js';
import {
  exceptionCsv,
  parseMeipingWorkbook,
  sourceChecksum,
} from '../src/migration/meiping-xls.js';

function workbookBuffer(rows: unknown[][], bookType: 'xls' | 'xlsx' = 'xls') {
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, '商品资料');
  const output = XLSX.write(workbook, { type: 'buffer', bookType }) as unknown;
  if (typeof output === 'string') return Buffer.from(output);
  if (output instanceof Uint8Array) return Buffer.from(output);
  throw new Error('Unexpected workbook output');
}

const headers = ['商品编号', '自有编号', '商品名称', '作者', '出版社', '价格', '条码', '类别'];
const meipingHeaders = [
  '商品编号',
  '商品名称',
  '类别',
  '商品条码',
  '单位',
  '作者',
  '出版商',
  '状态',
  '特价商品',
  '定价',
  '销售折扣',
  '批发折扣',
  '采购折扣',
  '备注',
];

describe('Meiping workbook parser and dry-run preflight', () => {
  it('reads legacy XLS and XLSX while preserving source row and external identifiers', () => {
    const buffer = workbookBuffer([
      headers,
      ['M-001', 'OWN-001', '测试绘本', '作者', '出版社', '39.8', '690000000001', '图书'],
    ]);
    const parsed = parseMeipingWorkbook(buffer);
    expect(parsed.missingMappedFields).toEqual([]);
    expect(parsed.rows[0]).toMatchObject({
      sourceRowNumber: 2,
      bookCode: 'M-001',
      internalCode: 'OWN-001',
      barcode: '690000000001',
      isbn: null,
      sourceCategoryType: 'BOOK',
      canonical: { title: '测试绘本', price: '39.8', inventory: 1 },
    });
    expect(
      parseMeipingWorkbook(
        workbookBuffer(
          [
            headers,
            ['M-001', 'OWN-001', '测试绘本', '作者', '出版社', '39.8', '690000000001', '图书'],
          ],
          'xlsx',
        ),
      ).rows,
    ).toHaveLength(1);
  });

  it('decodes Chinese legacy XLS headers and maps the Meiping columns without treating barcodes as ISBN', () => {
    const parsed = parseMeipingWorkbook(
      workbookBuffer([
        meipingHeaders,
        [
          '150001',
          '测试绘本',
          '少儿',
          '690000000001',
          '本',
          '测试作者',
          '测试出版商',
          '正常',
          '否',
          38,
          1,
          1,
          1,
          '',
        ],
      ]),
    );
    expect(parsed.headers).toEqual(meipingHeaders);
    expect(parsed.missingMappedFields).toEqual([]);
    expect(parsed.rows[0]).toMatchObject({
      sourceRowNumber: 2,
      bookCode: '150001',
      barcode: '690000000001',
      isbn: null,
      sourceCategory: '少儿',
      sourceCategoryType: 'BOOK',
      canonical: { title: '测试绘本', publisher: '测试出版商', price: 38, inventory: 1 },
    });
  });

  it('excludes a formula summary row while preserving the product source row number', () => {
    const sheet = XLSX.utils.aoa_to_sheet([
      meipingHeaders,
      ['150001', '测试绘本', '文学', '690000000001', '本', '', '', '正常', '否', 38, 1, 1, 1, ''],
      [null, null, null, null, null, null, null, null, null, null, null, null, null, null],
    ]);
    sheet.J2 = { t: 'n', v: 38, f: '10+28' };
    sheet.A3 = { t: 'n', v: 1, f: 'COUNTA(A2:A2)' };
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, '商品资料');
    const output = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as unknown;
    if (typeof output === 'string') throw new Error('Unexpected string workbook output');
    if (!(output instanceof Uint8Array)) throw new Error('Unexpected workbook output');
    const buffer = Buffer.from(output);
    const parsed = parseMeipingWorkbook(buffer);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]!.sourceRowNumber).toBe(2);
    expect(parsed.rows[0]!.hasFormula).toBe(true);
    const report = buildMeipingPreflight(parsed.rows, {
      storeId: 'store-east-test',
      storeCode: 'TEST-EAST',
    });
    expect(report.rows[0]!.issues.map((item) => item.code)).toContain('FORMULA_ROW_REVIEW');
  });

  it('keeps missing fields as row-level exceptions instead of dropping records', () => {
    const parsed = parseMeipingWorkbook(
      workbookBuffer([
        ['商品编号', '商品名称', '条码', '类别'],
        ['M-002', '', '690000000002', '其他商品'],
      ]),
    );
    expect(parsed.missingMappedFields).toContain('MISSING_COLUMN_PRICE');
    const report = buildMeipingPreflight(
      parsed.rows,
      { storeId: 'store-east-test', storeCode: 'TEST-EAST' },
      {
        missingMappedFields: parsed.missingMappedFields,
      },
    );
    expect(report.totalRows).toBe(1);
    expect(report.exceptionRows).toBe(1);
    expect(report.rows[0]!.issues.map((item) => item.code)).toEqual(
      expect.arrayContaining(['TITLE_REQUIRED', 'MISSING_COLUMN_PRICE', 'NON_BOOK_CATEGORY']),
    );
  });

  it('flags duplicate and conflicting barcodes without merging rows', () => {
    const parsed = parseMeipingWorkbook(
      workbookBuffer([
        headers,
        ['M-003', 'OWN-003', '相同商品', '作者', '出版社', '20', '690000000003', '图书'],
        ['M-004', 'OWN-004', '相同商品', '作者', '出版社', '20', '690000000003', '图书'],
        ['M-005', 'OWN-005', '不同商品', '作者', '出版社', '21', '690000000003', '图书'],
      ]),
    );
    const report = buildMeipingPreflight(parsed.rows, {
      storeId: 'store-east-test',
      storeCode: 'TEST-EAST',
    });
    expect(report.totalRows).toBe(3);
    expect(report.rows.map((row) => row.sourceRowNumber)).toEqual([2, 3, 4]);
    expect(report.rows[0]!.issues.map((item) => item.code)).toContain('DUPLICATE_BARCODE');
    expect(report.rows[2]!.issues.map((item) => item.code)).toContain('BARCODE_CONFLICT');
    expect(report.exceptionReportCsv).toContain('BARCODE_CONFLICT');
    expect(report.rows[0]!.blockingIssues.map((item) => item.code)).toContain('DUPLICATE_BARCODE');
    expect(report.rows[2]!.blockingIssues.map((item) => item.code)).toContain('BARCODE_CONFLICT');
    expect(report.exceptionReportCsv).toContain('blocking_issue_codes');
  });

  it('keeps missing author and publisher as metadata warnings without blocking a candidate', () => {
    const parsed = parseMeipingWorkbook(
      workbookBuffer([
        headers,
        ['M-008', 'OWN-008', '作者待完善', '', '', '20', '690000000008', '图书'],
      ]),
    );
    const report = buildMeipingPreflight(parsed.rows, {
      storeId: 'store-east-test',
      storeCode: 'TEST-EAST',
    });
    const item = report.rows[0]!;
    expect(item.disposition).toBe('CREATE_CANDIDATE');
    expect(item.metadataWarnings.map((issue) => issue.code)).toEqual([
      'AUTHOR_MISSING',
      'PUBLISHER_MISSING',
    ]);
    expect(item.blockingIssues).toHaveLength(0);
    expect(report.createCandidateRows).toBe(1);
    expect(report.metadataWarningRows).toBe(1);
    expect(report.exceptionRows).toBe(0);
  });

  it('allows zero-price and multiple metadata issues while blocking normal sale', () => {
    const parsed = parseMeipingWorkbook(
      workbookBuffer([
        headers,
        ['M-009', 'OWN-009', '零价格待完善', '', '', '0', '690000000009', '图书'],
      ]),
    );
    const report = buildMeipingPreflight(parsed.rows, {
      storeId: 'store-east-test',
      storeCode: 'TEST-EAST',
    });
    const item = report.rows[0]!;
    expect(item.disposition).toBe('CREATE_CANDIDATE');
    expect(item.metadataWarnings).toHaveLength(2);
    expect(item.saleBlocked.map((issue) => issue.code)).toEqual(['ZERO_PRICE']);
    expect(item.blockingIssues).toHaveLength(0);
    expect(report.createCandidateRows).toBe(1);
    expect(report.metadataWarningRows).toBe(1);
    expect(report.saleBlockedRows).toBe(1);
    expect(report.exceptionRows).toBe(0);
    expect(report.exceptionReportCsv).toContain('ZERO_PRICE');
    expect(report.exceptionReportCsv).toContain('AUTHOR_MISSING|PUBLISHER_MISSING');
  });

  it('exports metadata-only rows and blocks unknown future errors conservatively', () => {
    const parsed = parseMeipingWorkbook(
      workbookBuffer([
        headers,
        ['M-010', 'OWN-010', '资料待完善', '', '', '20', '690000000010', '图书'],
      ]),
    );
    const metadataOnly = buildMeipingPreflight(parsed.rows, {
      storeId: 'store-east-test',
      storeCode: 'TEST-EAST',
    });
    expect(metadataOnly.rows[0]!.disposition).toBe('CREATE_CANDIDATE');
    expect(metadataOnly.exceptionRows).toBe(0);
    expect(metadataOnly.exceptionReportCsv).toContain('AUTHOR_MISSING|PUBLISHER_MISSING');

    const futureError = buildMeipingPreflight(
      parsed.rows,
      {
        storeId: 'store-east-test',
        storeCode: 'TEST-EAST',
      },
      { missingMappedFields: ['FUTURE_ERROR_CODE'] },
    );
    expect(futureError.rows[0]!.disposition).toBe('REVIEW');
    expect(futureError.rows[0]!.blockingIssues.map((item) => item.code)).toContain(
      'FUTURE_ERROR_CODE',
    );
  });

  it('keeps expanded exception CSV columns safe from spreadsheet formula execution', () => {
    const maliciousTitle = '=HYPERLINK("https://example.invalid","unsafe")';
    const maliciousBarcode = '\t@SUM(1,2)';
    const rows = [
      {
        sourceRowNumber: 2,
        title: maliciousTitle,
        barcode: maliciousBarcode,
        category: 'BOOK' as const,
        disposition: 'REVIEW',
        metadataWarningCodes: ['AUTHOR_MISSING'],
        blockingIssueCodes: ['BARCODE_CONFLICT'],
        saleBlockedCodes: [],
      },
      {
        sourceRowNumber: 3,
        title: ' \r\n+1+2',
        barcode: '-1+2',
        category: 'BOOK' as const,
        disposition: 'REVIEW',
        metadataWarningCodes: [],
        blockingIssueCodes: ['TITLE_REQUIRED'],
        saleBlockedCodes: [],
      },
      {
        sourceRowNumber: 4,
        title: '\u200b-1+2',
        barcode: '@SUM(A1:A2)',
        category: 'BOOK' as const,
        disposition: 'CREATE_CANDIDATE',
        metadataWarningCodes: [],
        blockingIssueCodes: [],
        saleBlockedCodes: ['ZERO_PRICE'],
      },
    ];
    const csv = exceptionCsv(rows);
    expect(csv).toContain('metadata_warning_codes,blocking_issue_codes,sale_blocked_codes');
    expect(csv).toContain(`"'=HYPERLINK(""https://example.invalid"",""unsafe"")"`);
    expect(csv).toContain(`"'\t@SUM(1,2)"`);
    expect(csv).toContain(`"' \r\n+1+2"`);
    expect(csv).toContain("'-1+2");
    expect(csv).toContain("'\u200b-1+2");
    expect(csv).toContain("'@SUM(A1:A2)");
    expect(rows[0]!.title).toBe(maliciousTitle);
    expect(rows[0]!.barcode).toBe(maliciousBarcode);
    expect(csv).toContain('BARCODE_CONFLICT');

    const parsed = parseMeipingWorkbook(
      workbookBuffer([
        headers,
        ['M-CSV', 'OWN-CSV', maliciousTitle, '作者', '出版社', 0, maliciousBarcode, '图书'],
      ]),
    );
    const report = buildMeipingPreflight(parsed.rows, {
      storeId: 'store-east-test',
      storeCode: 'TEST-EAST',
    });
    expect(report.rows[0]!.rawColumns['商品名称']).toBe(maliciousTitle);
    expect(report.rows[0]!.rawColumns['条码']).toBe(maliciousBarcode);
    expect(report.rows[0]!.sourceIdentifiers.barcode).toBe(maliciousBarcode.trim());
    expect(report.exceptionReportCsv).toContain("'=HYPERLINK");
  });

  it('keeps assumed stock explicit and isolates the selected store', () => {
    const parsed = parseMeipingWorkbook(
      workbookBuffer([
        headers,
        ['M-006', 'OWN-006', '待盘点绘本', '作者', '出版社', '0', '690000000006', '图书'],
      ]),
    );
    const east = buildMeipingPreflight(parsed.rows, {
      storeId: 'store-east-test',
      storeCode: 'TEST-EAST',
    });
    const south = buildMeipingPreflight(parsed.rows, {
      storeId: 'store-south-test',
      storeCode: 'TEST-SOUTH',
    });
    expect(east.sourceStoreId).not.toBe(south.sourceStoreId);
    expect(east.rows[0]!.inventoryBasis).toBe('ASSUMED_PENDING_STOCKTAKE');
    expect(east.inventoryApproval).toBe('PENDING_ADMIN_REVIEW');
    expect(east.assumedInventoryRows).toBe(1);
    expect(east.sourceCountRows).toBe(0);
    expect(east.invalidSourceCountRows).toBe(0);
    expect(east.plannedInventoryTotal).toBe(1);
    expect(east.rows[0]!.issues.map((item) => item.code)).toContain('ZERO_PRICE');
  });

  it('produces stable checksums for duplicate-file detection without writing a database', () => {
    const first = workbookBuffer([
      headers,
      ['M-007', 'OWN-007', 'Checksum', '作者', '出版社', '10', '690000000007', '图书'],
    ]);
    const second = Buffer.from(first);
    expect(sourceChecksum(first)).toBe(sourceChecksum(second));
    expect(sourceChecksum(first)).toHaveLength(64);
  });

  it('carries an explicit physical-count column through preflight without changing no-count files', () => {
    const countHeaders = [...headers, '盘点库存'];
    const parsed = parseMeipingWorkbook(
      workbookBuffer([
        countHeaders,
        ['M-010', 'OWN-010', '绘本A', '作者', '出版社', '10', '690000000010', '图书', 2],
        ['M-011', 'OWN-011', '绘本B', '作者', '出版社', '10', '690000000011', '图书', 1],
        ['M-012', 'OWN-012', '绘本C', '作者', '出版社', '10', '690000000012', '图书', 4],
      ]),
    );
    expect(parsed.rows.map((row) => row.countedQuantity)).toEqual([2, 1, 4]);
    expect(parsed.rows.every((row) => row.inventoryBasis === 'SOURCE_PHYSICAL_COUNT')).toBe(true);
    const report = buildMeipingPreflight(parsed.rows, {
      storeId: 'store-east-test',
      storeCode: 'TEST-EAST',
    });
    expect(report.rows.map((row) => row.plannedInventory)).toEqual([2, 1, 4]);
    expect(report.createCandidateRows).toBe(3);
    expect(report.assumedInventoryRows).toBe(0);
    expect(report.sourceCountRows).toBe(3);
    expect(report.invalidSourceCountRows).toBe(0);
    expect(report.plannedInventoryTotal).toBe(7);
  });

  it('blocks an explicit but invalid physical count instead of assuming one unit', () => {
    const parsed = parseMeipingWorkbook(
      workbookBuffer([
        [...headers, '盘点库存'],
        ['M-013', 'OWN-013', '非法数量', '作者', '出版社', '10', '690000000013', '图书', 'abc'],
      ]),
    );
    expect(parsed.rows[0]).toMatchObject({
      countedQuantity: null,
      inventoryBasis: 'SOURCE_COUNT_INVALID',
    });
    const report = buildMeipingPreflight(parsed.rows, {
      storeId: 'store-east-test',
      storeCode: 'TEST-EAST',
    });
    expect(report.rows[0]!.issues.map((item) => item.code)).toContain('INVENTORY_INVALID');
    expect(report.blockingRows).toBe(1);
    expect(report.invalidSourceCountRows).toBe(1);
    expect(report.assumedInventoryRows).toBe(0);
    expect(report.plannedInventoryTotal).toBe(0);
  });

  it('accepts an explicit zero count without creating a zero-price exception', () => {
    const parsed = parseMeipingWorkbook(
      workbookBuffer([
        [...headers, '盘点库存'],
        ['M-014', 'OWN-014', '零库存', '作者', '出版社', '10', '690000000014', '图书', 0],
      ]),
    );
    const report = buildMeipingPreflight(parsed.rows, {
      storeId: 'store-east-test',
      storeCode: 'TEST-EAST',
    });
    expect(report.rows[0]!.plannedInventory).toBe(0);
    expect(report.plannedInventoryTotal).toBe(0);
    expect(report.blockingRows).toBe(0);
    expect(report.saleBlockedRows).toBe(0);
  });

  it.skipIf(!process.env.MEIPING_EAST_CONTRACT_WORKBOOK)(
    'reconciles the protected East Gate converted workbook to 924 SKUs / 982 books',
    async () => {
      const buffer = await readFile(process.env.MEIPING_EAST_CONTRACT_WORKBOOK!);
      const checksum = sourceChecksum(buffer);
      expect(checksum).toBe('ba174e3c14f0629235440b2e1fa5eb05d8ab458838869ec08f73d355256553f8');
      const parsed = parseMeipingWorkbook(buffer);
      const report = buildMeipingPreflight(parsed.rows, {
        storeId: 'UNCONFIRMED_PENDING_FORMAL_EAST_STORE_ID',
        storeCode: 'UNCONFIRMED_PENDING_FORMAL_EAST_STORE_CODE',
        // The checksum is added by the route, not by the offline CLI.
      });
      report.sourceChecksum = checksum;
      expect(report).toMatchObject({
        totalRows: 924,
        createCandidateRows: 924,
        exceptionRows: 0,
        blockingRows: 0,
        saleBlockedRows: 0,
        metadataWarningRows: 385,
        assumedInventoryRows: 0,
        sourceCountRows: 924,
        invalidSourceCountRows: 0,
        plannedInventoryTotal: 982,
      });
      expect(report.rows.every((row) => row.disposition === 'CREATE_CANDIDATE')).toBe(true);
      const decisions = buildMeipingSourceCountDecisions(report);
      expect(decisions).toHaveLength(924);
      expect(decisions.reduce((sum, decision) => sum + decision.countedQuantity, 0)).toBe(982);
      const plan = buildMeipingReviewPlan(report, {
        storeId: report.sourceStoreId,
        expectedChecksum: checksum,
        decisions,
      });
      expect(plan.status).toBe('REVIEW_INPUT_COMPLETE');
      expect(plan.countedQuantityTotal).toBe(982);
      expect(plan.draftCatalogRows).toHaveLength(924);
      expect(plan.issues).toEqual([]);
    },
  );
});
