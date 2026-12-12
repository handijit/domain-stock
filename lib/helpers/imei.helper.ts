/** A serial number as an IMEI check reads it: spaces and dashes left out. */
const imeiDigits = (value: string): string => value.replace(/[\s-]/g, "");

/** Luhn: from the right, every second digit doubled (less 9 above 9); the sum ends in 0. */
const luhnValid = (digits: string): boolean => {
  let sum = 0;
  for (let index = 0; index < digits.length; index += 1) {
    let digit = Number(digits[digits.length - 1 - index]);
    if (index % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
};

export { imeiDigits, luhnValid };
