/** OpenRouter's USD per million tokens. */
export type ModelPrice = { input: number; output: number }

export type ModelPriceQuery = { id: string; label: string }

export const modelPriceKey = (query: ModelPriceQuery): string => `${query.id}\u0000${query.label}`
