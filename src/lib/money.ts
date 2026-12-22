import Decimal from "decimal.js";

export type Money = Decimal;
export const D = (v: Decimal.Value) => new Decimal(v);
export const ZERO = D(0);

/** Round to the centavo, half a centavo up. */
export const centavo = (v: Decimal) => v.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
export const min = (a: Decimal, b: Decimal) => (a.lt(b) ? a : b);
export const sum = (values: Decimal[]) => values.reduce((a, b) => a.plus(b), ZERO);

export function peso(v: Decimal.Value): string {
  const [whole, cents] = D(v).toFixed(2).split(".") as [string, string];
  return "₱" + whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + "." + cents;
}

export const percent = (rate: Decimal.Value) => D(rate).times(100).toDecimalPlaces(4).toString() + "%";
