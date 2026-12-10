import { unicreditEmailSender } from '@constants';
import type { TransactionObject } from '@types';
import { addDays, endOfMonth, format, isSameMonth, parse, startOfMonth } from 'date-fns';
import type { ImapSimple } from 'imap-simple';
import { simpleParser } from 'mailparser';
import {
  connectToImapServer,
  disconnectFromImapServer,
  fetchEmails,
  openInbox,
  validateEmailCredentials,
} from './fetchEmailAttachment';

/**
 * Parses an amount from a UniCredit alert, e.g. `-1.00 CZK`, `-19,814.91 CZK` or `36,00 CZK`.
 * A comma is the decimal separator only when there is no dot.
 *
 * @param raw - The raw amount including the currency.
 * @returns The amount as a number.
 */
export const parseUnicreditAmount = (raw: string): number => {
  const amount = raw.includes('.') ? raw.replace(/,/g, '') : raw.replace(',', '.');
  return Number.parseFloat(amount.replace(/[^\d.-]/g, ''));
};

/**
 * Parses a UniCredit alert email into a transaction. Two kinds are supported:
 * - account movement ("Informace o pohybu na účtu"): signed amount, counterparty and details
 * - card payment ("Informace o platbě kartou"): unsigned amount, no merchant name, so the label
 *   is just the card and the category has to be set manually
 *
 * @param body - The HTML or plain-text body of the email.
 * @returns The transaction, or `null` if the email is not a transaction alert.
 * @throws An error if the alert is missing the amount or the date.
 */
export const parseUnicreditEmail = (body: string): TransactionObject | null => {
  const isAccountMovement = body.includes('proběhla transakce');
  const isCardPayment = body.includes('Číslo karty:');

  if (!isAccountMovement && !isCardPayment) {
    return null;
  }

  // "Key: value<br/>" lines -> { Key: value }
  const fields: Record<string, string> = {};
  for (const line of body.replace(/<[^>]+>/g, '\n').split('\n')) {
    const [key, ...rest] = line.split(':');
    if (rest.length) {
      fields[key.trim()] = rest.join(':').trim();
    }
  }

  const amount = parseUnicreditAmount(fields.Částka ?? '');
  // "10.12.2026 11:30:18" (account) or "10.12.2026 11:36" (card) -> "10.12.2026"
  const date = (fields.Datum ?? fields.Dne ?? '').split(' ')[0];

  if (Number.isNaN(amount) || !date) {
    throw new Error('❌  Unable to parse UniCredit alert: amount or date is missing');
  }

  if (isCardPayment) {
    return {
      trailingSpace: ' ',
      // Card alerts show the amount without a sign, a card payment is always an expense
      value: -Math.abs(amount),
      date,
      source: 'unicredit',
      bankAccount: '',
      label: `Platba kartou ${fields['Číslo karty']}`,
    };
  }

  return {
    trailingSpace: ' ',
    value: amount,
    date,
    source: 'unicredit',
    // "0-123456789/0800" -> "123456789/0800", same format as FIO and whitelisted accounts
    bankAccount: (fields['Číslo účtu protistrany'] ?? '').replace(/^0+-/, ''),
    label: [fields['Název účtu protistrany'], fields['Detaily transakce']].filter(Boolean).join(' '),
  };
};

/**
 * Fetches UniCredit transactions for the target month from the alert emails in the inbox.
 * Alerts are set in UniCredit Online Banking -> Nastavení -> Notifikace -> Transakce.
 *
 * @param targetMonth - Any date within the month to fetch transactions for.
 * @returns A promise that resolves to the transactions of the target month.
 * @throws An error if fetching or parsing the emails fails.
 */
export const fetchUnicreditTransactions = async (targetMonth: Date): Promise<TransactionObject[]> => {
  validateEmailCredentials();

  let connection: ImapSimple | undefined;

  try {
    connection = await connectToImapServer();
    await openInbox(connection);

    // Alerts arrive right after the transaction, a few extra days cover late delivery
    const searchCriteria = [
      ['FROM', unicreditEmailSender],
      ['SINCE', format(startOfMonth(targetMonth), 'dd-MMM-yyyy')],
      ['BEFORE', format(addDays(endOfMonth(targetMonth), 3), 'dd-MMM-yyyy')],
    ];
    const messages = await fetchEmails(connection, searchCriteria, { bodies: [''], markSeen: false });
    console.log(`📥  Fetched ${messages.length} UniCredit emails`);

    const transactions: TransactionObject[] = [];

    for (const message of messages) {
      const mail = await simpleParser(message.parts[0].body);
      const transaction = parseUnicreditEmail(mail.html || mail.text || '');

      if (!transaction) {
        console.log(`⏩  Skipping UniCredit email: ${mail.subject}`);
        continue;
      }

      if (isSameMonth(parse(transaction.date, 'dd.MM.yyyy', new Date()), targetMonth)) {
        transactions.push(transaction);
      }
    }

    console.log(`💪  ${transactions.length} UniCredit transactions parsed`);

    return transactions;
  } catch (error) {
    throw new Error(`❌  Error fetching UniCredit transactions: ${error.message}`, {
      cause: error,
    });
  } finally {
    if (connection) {
      disconnectFromImapServer(connection);
    }
  }
};
