# Saving a sixth card

Feature: [Checkout › Save card](../features/checkout/save-card.md)

## Difference

The code allows 5 saved cards; the API spec says 10.

- **Code:** Customer can save up to 5 cards.
- **API spec:** Customer can save up to 10 cards.

## Impact

**High**. API clients following the spec get an error on the sixth card.

## Solution

Correct the API spec: 5 cards.

## Sources

| Source        | Says          | Link                  | Updated    |
| ------------- | ------------- | --------------------- | ---------- |
| Code (actual) | Limit 5       | `src/cards.ts:12`     | 2026-09-02 |
| API spec      | Limit 10      | `openapi.yaml:88`     | 2026-03-11 |
