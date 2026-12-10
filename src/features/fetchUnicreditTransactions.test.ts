import { expect, test } from 'vitest';
import { parseUnicreditAmount, parseUnicreditEmail } from './fetchUnicreditTransactions';

const alert = `<html> Dobrý den,<br/>
na Vašem účtu č. 1234567890 (CZK) NOVAK JAN právě proběhla transakce s následujícími údaji:<br/>
<br/>
Částka: -1.00 CZK<br/>
Číslo účtu protistrany: 0-123456789/0800<br/>
Název účtu protistrany: fio bu<br/>
Variabilní symbol: <br/>
Specifický symbol: <br/>
Detaily transakce: test<br/>
Datum: 10.12.2026 11:30:18<br/>
<br/>
S pozdravem,<br/>
Vaše UniCredit Bank<br/>
</html>`;

test('parse UniCredit account movement alert', () => {
  expect(parseUnicreditEmail(alert)).toEqual({
    trailingSpace: ' ',
    value: -1,
    date: '10.12.2026',
    source: 'unicredit',
    bankAccount: '123456789/0800',
    label: 'fio bu test',
  });
});

const cardAlert = `Online Banking Vás informuje o provedení platby kartou

Číslo karty: 5000 XXXX XXXX 0001
Dne: 10.12.2026 11:36
Částka: 36,00 CZK

UniCredit Bank Czech Republic and Slovakia, a.s.`;

test('parse UniCredit card payment alert as an expense', () => {
  expect(parseUnicreditEmail(cardAlert)).toEqual({
    trailingSpace: ' ',
    value: -36,
    date: '10.12.2026',
    source: 'unicredit',
    bankAccount: '',
    label: 'Platba kartou 5000 XXXX XXXX 0001',
  });
});

test('skip other UniCredit emails', () => {
  expect(parseUnicreditEmail('<html>Vaše upozornění bylo vytvořeno.</html>')).toBeNull();
});

test('throw when the alert has no amount', () => {
  expect(() => parseUnicreditEmail(alert.replace('-1.00 CZK', ''))).toThrow();
});

test('parse UniCredit amounts', () => {
  expect(parseUnicreditAmount('-1.00 CZK')).toBe(-1);
  expect(parseUnicreditAmount('-19,814.91 CZK')).toBe(-19814.91);
  expect(parseUnicreditAmount('56370.00 CZK')).toBe(56370);
  expect(parseUnicreditAmount('36,00 CZK')).toBe(36);
  expect(parseUnicreditAmount('-1 234,50 CZK')).toBe(-1234.5);
});
