import { expect, test } from 'vitest';
import { checkAnswer } from '../src/answers.ts';
import { readBarcode } from '../src/barcodes.ts';

test('a barcode is kept as its digits, however it is typed or read', () => {
  expect(readBarcode('2000000000015')).toBe('2000000000015');
  expect(readBarcode(' 2 000000-000015 ')).toBe('2000000000015');
  expect(readBarcode('96385074')).toBe('96385074');
  // The same one, as two kinds of phone read it.
  expect(readBarcode('012345678905')).toBe('0012345678905');
  expect(readBarcode('0012345678905')).toBe('0012345678905');
});

test('one that is misread or is something else is noticed', () => {
  for (const wrong of ['2000000000016', '2000000000051', '200000000001', '12345', '', '00000000']) {
    expect(readBarcode(wrong), wrong).toBeUndefined();
  }
  for (const wrong of ['https://example.com', '２000000000015', 2000000000015, null, undefined]) {
    expect(readBarcode(wrong)).toBeUndefined();
  }
});

test('it is an answer about an Item, and can be taken back', () => {
  expect(checkAnswer('barcode', '012345678905')).toBe('0012345678905');
  expect(checkAnswer('barcode', null)).toBeNull();
  expect(checkAnswer('barcode', 'Tea')).toBeUndefined();
});
