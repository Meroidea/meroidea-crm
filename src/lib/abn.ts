/** The ABR's check for an Australian Business Number: 11 digits, weighted, modulus 89. */
export function isValidAbn(value: string): boolean {
  const digits = value.replace(/\s/g, '');
  if (!/^\d{11}$/.test(digits)) return false;
  const weights = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
  const sum = [...digits].reduce((total, digit, index) => {
    const value = index === 0 ? Number(digit) - 1 : Number(digit);
    return total + value * weights[index]!;
  }, 0);
  return sum % 89 === 0;
}
