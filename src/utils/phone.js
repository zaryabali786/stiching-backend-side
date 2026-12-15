import { parsePhoneNumberFromString } from 'libphonenumber-js/max';

/**
 * A delivery phone, checked against the numbering plan of its own country.
 * Numbers with a "+" carry their country; a local number (03xx…) is read as Pakistani.
 * Returns the number in international form ("+923001234567"), or throws when it is not a real number.
 */
export function cleanDeliveryPhone(raw, makeError) {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  const parsed = parsePhoneNumberFromString(text, 'PK');
  if (!parsed || !parsed.isValid()) throw makeError('That phone number is not valid for its country. Check the digits and the country code.');
  return parsed.number;
}
