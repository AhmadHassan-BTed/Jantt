/** Parameter bag for `{name}` placeholders in translated strings. */
export type Params = Readonly<Record<string, string | number>>;

/** Nested dictionary shape enforcement so `en` matches `de` exactly at compile time. */
export type Shape<T> = {
  readonly [K in keyof T]: T[K] extends string ? string : Shape<T[K]>;
};

/** Dotted union of all leaf message keys in a nested message dictionary. */
export type Leaves<T, Prefix extends string = ''> = T extends string
  ? Prefix extends ''
    ? never
    : Prefix
  : {
      [K in keyof T & string]: T[K] extends string
        ? `${Prefix}${K}`
        : Leaves<T[K], `${Prefix}${K}.`>;
    }[keyof T & string];
