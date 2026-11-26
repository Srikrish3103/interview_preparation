# SOLID & DRY — where to look in the code

| Principle | Meaning | Example in this repo |
|---|---|---|
| **S**ingle responsibility | One reason to change | `clusters.repository.ts` = SQL only; `clusters.service.ts` = business rules; `clusters.routes.ts` = HTTP only |
| **O**pen/closed | Extend without modifying | New broker = new class implementing `MessageBus`; `MetricsService` unchanged. Same for `ReportStorage` (local/S3) |
| **L**iskov substitution | Implementations are interchangeable | `InMemoryBus`, `KafkaBus`, `SqsBus`, `RabbitMqBus` all implement the same interface, so callers never change when one is swapped; same for `InMemoryRawEventStore` ↔ `MongoRawEventStore` |
| **I**nterface segregation | Small, focused interfaces | `MetricsService` depends on `MessagePublisher` (publish only), not the whole `MessageBus` |
| **D**ependency inversion | Depend on abstractions; wire concretes in one place | `container.ts` is the composition root; `createApp(deps)` takes everything as arguments → tests inject fakes |
| **DRY** | One source of truth | zod schemas used for validation **and** OpenAPI docs; one `errorHandler`; one `withTenant()`; one `withRetry()` used by pricing client and worker |

Patterns used: Repository, Factory (`messaging/factory.ts`), Decorator/Composite (`FallbackPricing`), Circuit Breaker, Cache-aside, Strategy (pricing providers), Composition Root / DI.

Layering rule (dependencies point inward):
```
routes (HTTP) → services (business rules) → repositories (SQL) → db
                    ↓
            interfaces: MessagePublisher, Cache, PricingProvider, ReportStorage, RawEventStore
```
