/** One argument for a POSIX shell: single quotes, an inner single quote written as '\''. */
export const shellQuote = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`;
