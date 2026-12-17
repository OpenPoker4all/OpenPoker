export function feeCreditDebit(amountCents: number, availableFeeCreditCents: number) {
  const grossCents = Math.max(0, Math.trunc(amountCents));
  const availableCents = Math.max(0, Math.trunc(availableFeeCreditCents));
  const feeCreditCoveredCents = Math.min(grossCents, availableCents);
  return {
    grossCents,
    feeCreditCoveredCents,
    serviceDebitCents: grossCents - feeCreditCoveredCents,
    remainingFeeCreditCents: availableCents - feeCreditCoveredCents,
  };
}
