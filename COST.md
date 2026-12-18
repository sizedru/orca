Ниже готовое техническое задание — можно целиком скопировать и отдать агенту-разработчику Orca.

---

# Вводные для реализации учёта токенов и стоимости (включая оценку по OpenRouter) для всех ACP-агентов в Orca

## Цель

Научить Orca считать и отображать расход токенов (вход, выход, чтение/запись кэша), заполненность контекста и стоимость в USD для **любого** ACP-агента, а не только тех, кто сам присылает `cost` (как `maki acp` или `claude-agent-acp`).
Если агент работает по подписке и не присылает стоимость (или присылает `0`), Orca должна оценивать эквивалентную стоимость по прайсу **OpenRouter** (с фолбэком на прямых провайдеров) и явно помечать такую сумму в UI тегом **`(OR)`** (например, `$0.134 (OR)`), чтобы отличать реальный счёт агента от расчётной оценки.

---

## 1. Источник прайсов (каталог цен)

### Рекомендуемый источник: `https://models.dev/api.json`

- Один статический JSON, кэшируется локально на диске (TTL ~24 часа; при старте прогревается в фоне, чтобы не тормозить запуск).
- **Почему лучше прямого OpenRouter API:** в одном файле сразу лежат и `openrouter` (~370 моделей), и прямые провайдеры (`anthropic`, `openai`, `google`, `xai`, `mistral`, `meta`, `zai`, `deepseek`, `opencode`), причем с уже нормализованными полями кэша.
- Формат записи в `catalog[providerSlug].models[modelKey]`:
  ```json
  {
    "cost": {
      "input": 4.0,
      "output": 20.0,
      "cache_read": 0.2,
      "cache_write": 5.0
    },
    "limit": {
      "context": 1000000,
      "output": 64000
    }
  }
  ```
  Все цены — в **USD за 1 000 000 токенов**.
- _(Альтернатива: `https://openrouter.ai/api/v1/models` — там цены в строках за 1 токен: `pricing.prompt`, `pricing.completion`, `pricing.input_cache_read`, `pricing.input_cache_write`, но нет прямых провайдеров вроде `meta/muse-wonder-1.0`.)_

### Алгоритм поиска модели в каталоге (нормализация `modelId`)

Агенты отдают имена моделей в разных форматах (`claude-opus-5-5`, `gpt-6.3-astra[medium]`, `gemini-4-neon-high`, `zai-glm-5-3`, `opencode-go/minimax-m4`, `deepseek-v4-1-flash-1017`). Чтобы попадание было ~100%:

1. **Порядок провайдеров в каталоге:** сначала `"openrouter"`, затем прямые провайдеры:
   `["openrouter", "anthropic", "openai", "google", "xai", "mistral", "meta", "zai", "deepseek", "opencode"]`.
2. **Функция нормализации ключа `normalize(id)`:**
   - отрезать префикс вендора до последнего `/` (`anthropic/claude-opus-5.5` → `claude-opus-5.5`);
   - привести к `lowercase`;
   - заменить `.` на `-` (`claude-opus-5.5` ↔ `claude-opus-5-5`, `glm-5.3` ↔ `glm-5-3`, `deepseek-v4.1-flash` ↔ `deepseek-v4-1-flash`).
3. **Список кандидатов из входящего `modelId` (от точного к общему):**
   - обрезать всё начиная с `[` (`gpt-6.3-astra[medium]` → `gpt-6.3-astra`);
   - добавить `normalize(base)`;
   - если есть плоский префикс вендора (`zai-`, `z-ai-`, `xai-`, `x-ai-`, `anthropic-`, `openai-`, `google-`, `mistral-`, `mistralai-`, `deepseek-`), добавить вариант без него (`zai-glm-5-3` → `glm-5-3`);
   - для накопленных кандидатов добавить варианты без effort-суффиксов (`-xhigh`, `-high`, `-medium`, `-low`, `-minimal`, `-max`, `-ultra`, `-fast`: `gemini-4-neon-high` → `gemini-4-neon`);
   - добавить варианты без хвостовой даты `-MMDD` или `-YYYYMMDD` (`deepseek-v4-1-flash-1017` → `deepseek-v4-1-flash`).
4. **Фильтрация записей в каталоге:**
   - пропускать тегированные алиасы OpenRouter с `:` в ключе (`:free`, `:tee`, `:extended`, `:nitro`, `:online` и т. д.);
   - пропускать записи с нулевыми ценами (`input == 0 && output == 0`);
   - если в найденной записи `cache_write` отсутствует или `== 0`, подставлять `cache_write = input` (иначе запись кэша ошибочно оценивается в `$0`).

### Формула расчёта стоимости

```text
costUSD = (
    freshInput * rate.input
  + output     * rate.output
  + cacheRead  * rate.cache_read
  + cacheWrite * (rate.cache_write > 0 ? rate.cache_write : rate.input)
) / 1_000_000
```

**Важно:** `freshInput` — это **только некэшированные** входные токены (см. раздел 3).

---

## 2. Откуда брать данные по каждому ACP-агенту (проверено на живом трафике)

### Сводная матрица источников

| Агент                                                | Контекст `used / size`                                                                                                              | Токены за ход (per-turn)                                                                                                                                                     | `cost` от агента                                                         | Модель хода                                                                  |
| :--------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------- | :--------------------------------------------------------------------------- |
| **Maki** (`maki acp`)                                | `usage_update`                                                                                                                      | —                                                                                                                                                                            | `usage_update.cost` (накопительный USD)                                  | `configOptions`                                                              |
| **Claude** (`@agentclientprotocol/claude-agent-acp`) | `usage_update`                                                                                                                      | `PromptResponse.usage` и `PromptResponse._meta.quota.model_usage[]` (включая вспомогательный `haiku`)                                                                        | `usage_update.cost` (накопительный USD, API-эквивалент даже на подписке) | `usage_update._meta["_claude/model"]`, `model_usage[].model`                 |
| **Codex** (`@agentclientprotocol/codex-acp`)         | `usage_update`                                                                                                                      | `PromptResponse.usage` и `PromptResponse._meta.quota.model_usage[]`                                                                                                          | нет (подписка)                                                           | `model_usage[].model`, `configOptions`                                       |
| **Antigravity** (`agy acp`)                          | `usage_update`                                                                                                                      | `PromptResponse.usage` (фолбэк: `usage_update._meta.antigravity.turnUsage`)                                                                                                  | нет (подписка)                                                           | `configOptions`                                                              |
| **OpenCode / OpenCode2** (`opencode acp`)            | `usage_update`                                                                                                                      | `PromptResponse.usage`                                                                                                                                                       | `usage_update.cost` (`0` на `opencode-go`, `> 0` на платных API)         | `configOptions`                                                              |
| **Mistral Vibe** (`vibe-acp`)                        | `usage_update`                                                                                                                      | `PromptResponse.usage`                                                                                                                                                       | `usage_update.cost` (отсутствует на OIDC-подписке)                       | `configOptions`                                                              |
| **Grok** (`grok agent stdio`)                        | **Нет `usage_update`!** Окно: `initialize._meta.modelState.availableModels[*]._meta.totalContextTokens`; `used`: `totalTokens` хода | `PromptResponse._meta.usage.modelUsage{}` (или `PromptResponse._meta.usage`, фолбэк: нотификация `_x.ai/session_notification` с `update.sessionUpdate === "turn_completed"`) | нет                                                                      | `PromptResponse._meta.modelId`, `initialize._meta.modelState.currentModelId` |
| **Muse** (`muse acp`)                                | `usage_update` (`used`, `size`)                                                                                                     | **По ACP не отдаёт!** Фолбэк: локальный файл `session.jsonl` (см. ниже)                                                                                                      | нет                                                                      | `model_completed.model` в `session.jsonl`, `configOptions`                   |

### Точные JSON-структуры из живых ответов

1. **Стандартный `session/update` → `usage_update`:**

   ```json
   {
     "sessionUpdate": "usage_update",
     "used": 21680,
     "size": 1000000,
     "cost": { "amount": 0.0999, "currency": "USD" },
     "_meta": {
       "_claude/model": "claude-opus-5-5",
       "antigravity": {
         "turnUsage": {
           "inputTokens": 10204,
           "outputTokens": 21,
           "cachedReadTokens": 0,
           "cachedWriteTokens": 0,
           "thoughtTokens": 19,
           "totalTokens": 10225
         }
       }
     }
   }
   ```

   **Важно:** `usage_update` может приходить и во время `session/new`, и в простое после ответа — нельзя отбрасывать нотификации вне активного `session/prompt`.

2. **Стандартный `PromptResponse.usage` (unstable ACP v1, но уже шлют Claude, Codex, AGY, OpenCode, Mistral):**

   ```json
   {
     "stopReason": "end_turn",
     "usage": {
       "inputTokens": 3570,
       "outputTokens": 5,
       "cachedReadTokens": 9856,
       "cachedWriteTokens": 0,
       "thoughtTokens": 0,
       "totalTokens": 13431
     }
   }
   ```

3. **Мультимодельная разбивка у Claude и Codex (`PromptResponse._meta.quota.model_usage`):**

   ```json
   {
     "_meta": {
       "quota": {
         "model_usage": [
           {
             "model": "claude-haiku-5-5",
             "token_count": { "totalTokens": 1224, "inputTokens": 1210, "outputTokens": 14 }
           },
           {
             "model": "claude-opus-5-5",
             "token_count": {
               "totalTokens": 21680,
               "inputTokens": 2,
               "cachedInputTokens": 9446,
               "cachedWriteTokens": 12228,
               "outputTokens": 4
             }
           }
         ]
       }
     }
   }
   ```

   У Claude `model_usage` содержит **полную** картину за ход, включая сабагентов, компакцию и скрытые вызовы `haiku` на генерацию заголовка. `token_count` и `model_usage` — оба **per-turn** (только за текущий `session/prompt`).

4. **Grok (`PromptResponse._meta` и `initialize._meta`):**
   - В `initialize` приходит `_meta.modelState.availableModels[i]._meta.totalContextTokens` (например `256000`).
   - В `PromptResponse._meta`:
     ```json
     {
       "modelId": "grok-4.7",
       "inputTokens": 19877,
       "outputTokens": 32,
       "cachedReadTokens": 2560,
       "reasoningTokens": 31,
       "totalTokens": 19909,
       "usage": {
         "inputTokens": 19877,
         "outputTokens": 32,
         "totalTokens": 19909,
         "cachedReadTokens": 2560,
         "cacheCreationTokens": 0,
         "reasoningTokens": 31,
         "modelUsage": {
           "grok-4.7": {
             "inputTokens": 19877,
             "outputTokens": 32,
             "totalTokens": 19909,
             "cachedReadTokens": 2560,
             "cacheCreationTokens": 0,
             "reasoningTokens": 31
           }
         }
       }
     }
     ```

5. **Фолбэк для Muse (чтение локального `session.jsonl`, без запуска CLI):**
   - Применять **только** если `agentInfo.name === "muse"` и `PromptResponse` пришёл без `usage` / `_meta.usage`.
   - Путь к корню: `$XDG_DATA_HOME/muse/sessions` (или `~/.local/share/muse/sessions`).
   - Файл лежит по пути `YYYY/MM/DD/<sessionId>/session.jsonl` (искать директорию `<sessionId>` на глубине до 4, сортируя каталоги дат по убыванию, найденный путь кэшировать на время сессии).
   - Хранить курсор `lastSeq = 0`. На `session/load` / `session/resume` заранее прокрутить `lastSeq` до максимального `sequence` в файле, чтобы не пересчитывать прошлые ходы.
   - После каждого `PromptResponse` дочитать строки с `obj.sequence > lastSeq` и `obj.payload.event.kind === "model_completed"`:
     ```json
     {
       "sequence": 75,
       "payload": {
         "event": {
           "kind": "model_completed",
           "model": "muse-spark-1.3",
           "usage": {
             "input_tokens": 36551,
             "output_tokens": 134,
             "cache_read_tokens": 35697,
             "cached_tokens": 35697,
             "cache_write_tokens": 0,
             "reasoning_tokens": 7
           }
         }
       }
     }
     ```
   - За один пользовательский ход с tool calls там будет несколько событий `model_completed` — их нужно просуммировать по `model` и обновить `lastSeq`.
   - У Muse `input_tokens` **всегда включает** `cache_read_tokens + cache_write_tokens`, а `output_tokens` **всегда включает** `reasoning_tokens`.

6. **Дополнительно (подписочные квоты по ACP — бонус, без CLI):**
   - `claude-agent-acp` и `codex-acp` объявляют `agentCapabilities.quota: {}`, пушат нотификацию `quota/status_update` и отвечают на RPC `quota/status` одинаковой структурой `{ pools: [{ poolId, label, meters: [{ meterId, label, usedPercent, resetsAt, remaining, unit }] }] }`, а тариф шлют в `auth/status_update` (`accounts[].label`) / `_auth/status_update` (`authStatus.label`).
   - `agy acp` шлёт название тарифа в `session/new` → `_meta.antigravity.tier.name` (без процентов квот).

---

## 3. Критически важная нормализация токенов (чтобы не задваивать кэш и thinking)

Разные агенты по-разному трактуют `inputTokens` и `outputTokens`:

- **Claude, Codex:** `inputTokens` — только **свежий** вход (`input + cachedRead + cachedWrite + output == total`).
- **OpenCode2:** `inputTokens` — только свежий вход, **но `thoughtTokens` не включён в `outputTokens`** (`input + cachedRead + output + thought == total`).
- **AGY:** `thoughtTokens` **уже включён** в `outputTokens` (`input + output == total`).
- **Grok, Mistral (`vibe-acp`), Muse:** `inputTokens` **уже включает** `cachedRead + cachedWrite`, а `outputTokens` **уже включает** `reasoning/thought` (`input + output == total`).

### Универсальное правило нормализации (без привязки к имени вендора)

Поля из JSON собираем с алиасами:

- `rawInput`: `inputTokens | input_tokens`
- `rawOutput`: `outputTokens | output_tokens`
- `cachedRead`: `cachedReadTokens | cachedInputTokens | cached_read_tokens | cached_input_tokens | cached_tokens`
- `cachedWrite`: `cachedWriteTokens | cacheCreationTokens | cacheWriteInputTokens | cached_write_tokens | cache_creation_tokens`
- `thought`: `thoughtTokens | reasoningTokens | reasoningOutputTokens | thought_tokens | reasoning_tokens`
- `total`: `totalTokens | total_tokens`

```text
cachedTotal = cachedRead + cachedWrite

// Если thought не вошёл в rawOutput — прибавляем (думающие токены тарифицируются как output)
if thought > 0 && total > 0 && (
    rawInput + rawOutput + thought == total ||
    rawInput + cachedTotal + rawOutput + thought == total
):
    output = rawOutput + thought
else:
    output = rawOutput

// Если cachedTotal уже внутри rawInput — вычитаем, чтобы получить чистый freshInput
if cachedTotal > 0 && total > 0 && rawInput >= cachedTotal && rawInput + output == total:
    freshInput = rawInput - cachedTotal
else:
    freshInput = rawInput
```

(Для `session.jsonl` у Muse, где нет поля `total`, всегда делаем `freshInput = max(0, rawInput - cachedTotal)`, `output = rawOutput`.)

---

## 4. Накопительная vs пошаговая стоимость, мультимодельные ходы и выбор модели

1. **Накопительный `UsageUpdate.cost`:**
   - По спецификации ACP `usage_update.cost.amount` — это **накопленная сумма за всю сессию** (не за один ход!).
   - Хранить `billedCumulativeCost` (изначально `0`; на `session/load` / `session/resume` сразу выставить в текущий `usage_update.cost.amount`, чтобы история не биллилась повторно).
   - На каждом ходе дельта от агента:
     `agentTurnCost = (cumCost > billedCumulativeCost) ? (cumCost - billedCumulativeCost) : null` (и обновить `billedCumulativeCost = cumCost`).
   - Нулевую цену `cost.amount === 0` (как у `opencode-go`) трактовать как **отсутствие цены** → переходить к оценке по каталогу OpenRouter.

2. **Определение конкретной модели хода (приоритет):**
   1. `model_usage` / `modelUsage` из `PromptResponse._meta` (даёт точные модели за ход);
   2. `PromptResponse._meta.modelId` (Grok) или `usage_update._meta["_claude/model"]` (Claude — важно, т. к. в `configOptions` у Claude часто стоит `"default"`!);
   3. текущая выбранная модель из `configOptions` (если не `"default"` и не `"auto"`);
   4. fallback на имя агента.

3. **Мультимодельный ход (например, Claude: `claude-haiku-5-5` + `claude-opus-5-5`):**
   - Основную модель ставить последней (чтобы её контекст стал текущим контекстом чата).
   - Если `agentTurnCost != null`: вспомогательные модели оцениваются по каталогу (`auxCost`), а основной модели пишется `max(0, agentTurnCost - sum(auxCost))`, чтобы сумма по строкам таблицы ровно сходилась с `agentTurnCost`.
   - Если `agentTurnCost == null`: каждая модель оценивается отдельно по каталогу OpenRouter и помечается как `estimated`.

4. **Разделение реального счёта и оценки `(OR)` в модели данных и UI:**
   - Хранить раздельно `reportedCost: number | null` и `estimatedCost: number | null` (или enum-источник):
     - только реальная цена от агента → `$0.566`
     - только оценка по каталогу OpenRouter → **`$0.134 (OR)`** (и в статус-баре, и в итогах сессии, и в таблице по моделям)
     - смешанная сессия (часть ходов с ценой, часть оценена) → `$0.566 (+$0.134 (OR))`
     - ни агент не прислал цену, ни модель не нашлась в каталоге → токены показываются, вместо цены `-`.

5. **Контекстное окно (`contextWindow`) — приоритет:**
   1. `usage_update.size` (если `> 0`);
   2. `initialize._meta.modelState.availableModels[modelId]._meta.totalContextTokens` (Grok);
   3. `limit.context` из найденной записи каталога `models.dev`.

---

Если нужно, могу дополнительно накидать набор JSON-фикстур (из реального трафика всех 7 агентов) для юнит-тестов парсера в Orca.

Вот готовый самодостаточный JSON с реальными фикстурами всех 7 агентов (личные email/org обезличены), мини-срезом прайсов `models.dev` и эталонными ожидаемыми результатами (`expected`) — можно положить прямо в юнит-тесты Orca и прогонять полностью офлайн:

```json
{
  "catalog": {
    "openrouter": {
      "models": {
        "anthropic/claude-opus-5.5": {
          "limit": { "context": 1000000, "output": 64000 },
          "cost": { "input": 4.0, "output": 20.0, "cache_read": 0.2, "cache_write": 5.0 }
        },
        "anthropic/claude-haiku-5.5": {
          "limit": { "context": 1000000, "output": 64000 },
          "cost": { "input": 0.1, "output": 0.5, "cache_read": 0.01, "cache_write": 0.125 }
        },
        "openai/gpt-6.3-astra": {
          "limit": { "context": 1050000, "output": 64000 },
          "cost": { "input": 8.0, "output": 40.0, "cache_read": 0.4, "cache_write": 10.0 }
        },
        "google/gemini-4-neon": {
          "limit": { "context": 1048576, "output": 65536 },
          "cost": { "input": 3.0, "output": 15.0, "cache_read": 0.15, "cache_write": 0.083333 }
        },
        "x-ai/grok-4.7": {
          "limit": { "context": 500000, "output": 64000 },
          "cost": { "input": 2.0, "output": 6.0, "cache_read": 0.5, "cache_write": null }
        },
        "z-ai/glm-5.3:free": {
          "limit": { "context": 1048576, "output": 64000 },
          "cost": { "input": 0.0, "output": 0.0, "cache_read": null, "cache_write": null }
        },
        "z-ai/glm-5.3": {
          "limit": { "context": 1048576, "output": 64000 },
          "cost": { "input": 0.0697, "output": 1.4, "cache_read": 0.0689, "cache_write": null }
        },
        "meta/muse-ember-1.1": {
          "limit": { "context": 1048576, "output": 64000 },
          "cost": { "input": 0.07, "output": 0.35, "cache_read": 0.002, "cache_write": null }
        },
        "meta/muse-spark-1.3": {
          "limit": { "context": 1007997, "output": 64000 },
          "cost": { "input": 1.25, "output": 4.25, "cache_read": 0.15, "cache_write": null }
        },
        "deepseek/deepseek-v4.1-flash": {
          "limit": { "context": 1048576, "output": 64000 },
          "cost": { "input": 0.05, "output": 0.48, "cache_read": 0.018, "cache_write": null }
        }
      }
    },
    "meta": {
      "models": {
        "muse-wonder-1.0": {
          "limit": { "context": 1007997, "output": 64000 },
          "cost": { "input": 4.0, "output": 20.0, "cache_read": 0.2, "cache_write": null }
        }
      }
    }
  },
  "modelLookupCases": [
    {
      "input": "claude-opus-5-5",
      "expectedProvider": "openrouter",
      "expectedKey": "anthropic/claude-opus-5.5"
    },
    {
      "input": "gpt-6.3-astra[medium]",
      "expectedProvider": "openrouter",
      "expectedKey": "openai/gpt-6.3-astra"
    },
    {
      "input": "gemini-4-neon-high",
      "expectedProvider": "openrouter",
      "expectedKey": "google/gemini-4-neon"
    },
    { "input": "grok-4.7", "expectedProvider": "openrouter", "expectedKey": "x-ai/grok-4.7" },
    { "input": "zai-glm-5-3", "expectedProvider": "openrouter", "expectedKey": "z-ai/glm-5.3" },
    {
      "input": "opencode-go/muse-ember-1.1",
      "expectedProvider": "openrouter",
      "expectedKey": "meta/muse-ember-1.1"
    },
    {
      "input": "deepseek-v4-1-flash-1017",
      "expectedProvider": "openrouter",
      "expectedKey": "deepseek/deepseek-v4.1-flash"
    },
    { "input": "muse-wonder-1.0", "expectedProvider": "meta", "expectedKey": "muse-wonder-1.0" }
  ],
  "agentFixtures": [
    {
      "name": "claude-agent-acp",
      "description": "Multi-model turn with reported cumulative USD cost, exclusive inputTokens, and ACP quotas",
      "initializeResult": {
        "protocolVersion": 1,
        "agentInfo": { "name": "@agentclientprotocol/claude-agent-acp", "version": "0.118.1" },
        "agentCapabilities": { "quota": {} }
      },
      "notifications": [
        {
          "method": "auth/status_update",
          "params": {
            "state": "authenticated",
            "accounts": [{ "label": "Claude Pro", "active": true, "email": "user@example.com" }]
          }
        },
        {
          "method": "quota/status_update",
          "params": {
            "pools": [
              {
                "poolId": "plan",
                "label": "Plan usage",
                "state": "available",
                "meters": [
                  {
                    "meterId": "five_hour",
                    "label": "5-hour limit",
                    "usedPercent": 0,
                    "window": "PT5H",
                    "resetsAt": "2026-12-18T00:30:00.000Z",
                    "status": "ok"
                  },
                  {
                    "meterId": "seven_day",
                    "label": "Weekly limit",
                    "usedPercent": 16,
                    "window": "P7D",
                    "resetsAt": "2026-12-22T07:00:00.000Z",
                    "status": "ok"
                  }
                ]
              },
              {
                "poolId": "extra_usage",
                "label": "Extra usage",
                "state": "unavailable",
                "meters": []
              }
            ]
          }
        },
        {
          "method": "session/update",
          "params": {
            "sessionId": "3836bafa-998f-4d5d-a37a-ce866b291022",
            "update": {
              "sessionUpdate": "usage_update",
              "used": 21680,
              "size": 1000000,
              "cost": { "amount": 0.0999292, "currency": "USD" },
              "_meta": { "_claude/model": "claude-opus-5-5" }
            }
          }
        }
      ],
      "promptResult": {
        "stopReason": "end_turn",
        "usage": {
          "inputTokens": 2,
          "outputTokens": 4,
          "cachedReadTokens": 9446,
          "cachedWriteTokens": 12228,
          "totalTokens": 21680
        },
        "_meta": {
          "quota": {
            "token_count": {
              "totalTokens": 21680,
              "inputTokens": 2,
              "cachedInputTokens": 9446,
              "cachedWriteTokens": 12228,
              "outputTokens": 4,
              "reasoningOutputTokens": 0
            },
            "model_usage": [
              {
                "model": "claude-haiku-5-5",
                "token_count": {
                  "totalTokens": 1224,
                  "inputTokens": 1210,
                  "cachedInputTokens": 0,
                  "cachedWriteTokens": 0,
                  "outputTokens": 14,
                  "reasoningOutputTokens": 0
                }
              },
              {
                "model": "claude-opus-5-5",
                "token_count": {
                  "totalTokens": 21680,
                  "inputTokens": 2,
                  "cachedInputTokens": 9446,
                  "cachedWriteTokens": 12228,
                  "outputTokens": 4,
                  "reasoningOutputTokens": 0
                }
              }
            ]
          }
        }
      },
      "expected": {
        "contextUsed": 21680,
        "contextWindow": 1000000,
        "costSource": "reported",
        "totalCostUsd": 0.0999292,
        "displayCost": "$0.100",
        "plan": "Claude Pro",
        "quotaLimits": [
          { "label": "5-hour limit", "usedPercent": 0 },
          { "label": "Weekly limit", "usedPercent": 16 }
        ],
        "models": [
          {
            "model": "claude-haiku-5-5",
            "freshInput": 1210,
            "output": 14,
            "cacheRead": 0,
            "cacheWrite": 0,
            "costUsd": 0.000128
          },
          {
            "model": "claude-opus-5-5",
            "freshInput": 2,
            "output": 4,
            "cacheRead": 9446,
            "cacheWrite": 12228,
            "costUsd": 0.0998012
          }
        ]
      }
    },
    {
      "name": "codex-acp",
      "description": "Subscription turn without cost, exclusive inputTokens, ACP quotas + credits",
      "initializeResult": {
        "protocolVersion": 1,
        "agentInfo": { "name": "@agentclientprotocol/codex-acp", "version": "2.16.1" },
        "agentCapabilities": { "quota": {} }
      },
      "notifications": [
        {
          "method": "auth/status_update",
          "params": {
            "state": "authenticated",
            "accounts": [{ "label": "ChatGPT Plus", "active": true, "email": "user@example.com" }]
          }
        },
        {
          "method": "session/update",
          "params": {
            "sessionId": "01a2857f-2514-72b2-bd71-6ab62428b625",
            "update": {
              "sessionUpdate": "usage_update",
              "used": 13431,
              "size": 258400
            }
          }
        },
        {
          "method": "quota/status_update",
          "params": {
            "pools": [
              {
                "poolId": "codex",
                "meters": [
                  {
                    "meterId": "primary",
                    "label": "5h limit",
                    "usedPercent": 12,
                    "window": "PT5H",
                    "resetsAt": "2026-12-18T00:13:59.000Z"
                  },
                  {
                    "meterId": "secondary",
                    "label": "Weekly limit",
                    "usedPercent": 14,
                    "window": "P7D",
                    "resetsAt": "2026-12-24T06:35:10.000Z"
                  }
                ]
              },
              {
                "poolId": "credits",
                "label": "Credits",
                "state": "exhausted",
                "meters": [
                  { "meterId": "balance", "unit": "credits", "remaining": 0, "status": "exceeded" }
                ]
              }
            ]
          }
        }
      ],
      "promptResult": {
        "stopReason": "end_turn",
        "usage": {
          "totalTokens": 13431,
          "inputTokens": 3570,
          "cachedReadTokens": 9856,
          "cachedWriteTokens": 0,
          "outputTokens": 5,
          "thoughtTokens": 0
        },
        "_meta": {
          "quota": {
            "model_usage": [
              {
                "model": "gpt-6.3-astra",
                "token_count": {
                  "totalTokens": 13431,
                  "inputTokens": 3570,
                  "cachedInputTokens": 9856,
                  "cacheWriteInputTokens": 0,
                  "outputTokens": 5,
                  "reasoningOutputTokens": 0
                }
              }
            ]
          }
        }
      },
      "expected": {
        "contextUsed": 13431,
        "contextWindow": 258400,
        "costSource": "catalogEstimate",
        "totalCostUsd": 0.0327024,
        "displayCost": "$0.033 (OR)",
        "plan": "ChatGPT Plus",
        "models": [
          {
            "model": "gpt-6.3-astra",
            "freshInput": 3570,
            "output": 5,
            "cacheRead": 9856,
            "cacheWrite": 0,
            "costUsd": 0.0327024
          }
        ]
      }
    },
    {
      "name": "agy-acp",
      "description": "Subscription tier in session/new._meta, thoughtTokens already included in outputTokens",
      "initializeResult": {
        "protocolVersion": 1,
        "agentInfo": { "name": "Antigravity ACP Server", "version": "1.5.30" },
        "agentCapabilities": {}
      },
      "sessionNewResult": {
        "sessionId": "fc17e032-3158-450e-b24e-515023298da2",
        "configOptions": [
          {
            "id": "model",
            "category": "model",
            "type": "select",
            "currentValue": "gemini-4-neon-high",
            "options": []
          }
        ],
        "_meta": {
          "antigravity": { "tier": { "name": "Google AI Pro", "id": "g1-pro-tier" } }
        }
      },
      "notifications": [
        {
          "method": "session/update",
          "params": {
            "sessionId": "fc17e032-3158-450e-b24e-515023298da2",
            "update": {
              "sessionUpdate": "usage_update",
              "used": 10225,
              "size": 1048576,
              "_meta": {
                "antigravity": {
                  "turnUsage": {
                    "inputTokens": 10204,
                    "outputTokens": 21,
                    "cachedReadTokens": 0,
                    "cachedWriteTokens": 0,
                    "thoughtTokens": 19,
                    "totalTokens": 10225
                  }
                }
              }
            }
          }
        }
      ],
      "promptResult": {
        "stopReason": "end_turn",
        "usage": {
          "inputTokens": 10204,
          "outputTokens": 21,
          "cachedReadTokens": 0,
          "cachedWriteTokens": 0,
          "thoughtTokens": 19,
          "totalTokens": 10225
        }
      },
      "expected": {
        "contextUsed": 10225,
        "contextWindow": 1048576,
        "costSource": "catalogEstimate",
        "totalCostUsd": 0.030927,
        "displayCost": "$0.031 (OR)",
        "plan": "Google AI Pro",
        "models": [
          {
            "model": "gemini-4-neon-high",
            "freshInput": 10204,
            "output": 21,
            "cacheRead": 0,
            "cacheWrite": 0,
            "costUsd": 0.030927
          }
        ]
      }
    },
    {
      "name": "opencode2-acp",
      "description": "Zero cost on subscription falls back to OpenRouter; thoughtTokens excluded from outputTokens and must be added",
      "initializeResult": {
        "protocolVersion": 1,
        "agentInfo": { "name": "OpenCode", "version": "2.5.1" },
        "agentCapabilities": {}
      },
      "sessionNewResult": {
        "sessionId": "ses_d7a86a3b4ffeVpNiZwQNbtAsqR",
        "configOptions": [
          {
            "id": "model",
            "category": "model",
            "type": "select",
            "currentValue": "opencode-go/muse-ember-1.1",
            "options": []
          }
        ]
      },
      "notifications": [
        {
          "method": "session/update",
          "params": {
            "sessionId": "ses_d7a86a3b4ffeVpNiZwQNbtAsqR",
            "update": {
              "sessionUpdate": "usage_update",
              "used": 9751,
              "size": 1048576,
              "cost": { "amount": 0, "currency": "USD" }
            }
          }
        }
      ],
      "promptResult": {
        "stopReason": "end_turn",
        "usage": {
          "inputTokens": 4373,
          "outputTokens": 8,
          "totalTokens": 9751,
          "thoughtTokens": 6,
          "cachedReadTokens": 5364
        },
        "_meta": {}
      },
      "expected": {
        "contextUsed": 9751,
        "contextWindow": 1048576,
        "costSource": "catalogEstimate",
        "totalCostUsd": 0.000321738,
        "displayCost": "$0.000 (OR)",
        "models": [
          {
            "model": "opencode-go/muse-ember-1.1",
            "freshInput": 4373,
            "output": 14,
            "cacheRead": 5364,
            "cacheWrite": 0,
            "costUsd": 0.000321738
          }
        ]
      }
    },
    {
      "name": "vibe-acp",
      "description": "Mistral Vibe OIDC omits cost; inputTokens INCLUDES cachedReadTokens (must subtract)",
      "initializeResult": {
        "protocolVersion": 1,
        "agentInfo": { "name": "@mistralai/mistral-vibe", "version": "3.2.2" },
        "agentCapabilities": {}
      },
      "sessionNewResult": {
        "sessionId": "850a270b-0918-8e71-ecf9-7709518aadd7",
        "configOptions": [
          {
            "id": "model",
            "category": "model",
            "type": "select",
            "currentValue": "zai-glm-5-3",
            "options": []
          }
        ]
      },
      "notifications": [
        {
          "method": "session/update",
          "params": {
            "sessionId": "850a270b-0918-8e71-ecf9-7709518aadd7",
            "update": {
              "sessionUpdate": "usage_update",
              "used": 10686,
              "size": 400000,
              "_meta": {
                "steps": 2,
                "promptTokens": 10683,
                "completionTokens": 3,
                "cachedTokens": 8640,
                "totalTokens": 10686,
                "tokensPerSecond": 0.0,
                "lastTurnDuration": 0.0,
                "lastTurnTotalTokens": 10686
              }
            }
          }
        }
      ],
      "promptResult": {
        "stopReason": "end_turn",
        "usage": {
          "totalTokens": 10686,
          "inputTokens": 10683,
          "outputTokens": 3,
          "cachedReadTokens": 8640
        }
      },
      "expected": {
        "contextUsed": 10686,
        "contextWindow": 400000,
        "costSource": "catalogEstimate",
        "totalCostUsd": 0.0007418931,
        "displayCost": "$0.001 (OR)",
        "models": [
          {
            "model": "zai-glm-5-3",
            "freshInput": 2043,
            "output": 3,
            "cacheRead": 8640,
            "cacheWrite": 0,
            "costUsd": 0.0007418931
          }
        ]
      }
    },
    {
      "name": "grok-agent-stdio",
      "description": "No standard usage_update or PromptResponse.usage; reads window from initialize._meta.modelState and inclusive tokens from PromptResponse._meta",
      "initializeResult": {
        "protocolVersion": 1,
        "agentCapabilities": {},
        "_meta": {
          "agentVersion": "2.0.21",
          "modelState": {
            "currentModelId": "grok-4.7",
            "availableModels": [
              {
                "modelId": "grok-4.7",
                "name": "Grok 4.7",
                "_meta": { "totalContextTokens": 256000 }
              }
            ]
          }
        }
      },
      "notifications": [
        {
          "method": "_x.ai/session_notification",
          "params": {
            "sessionId": "69246538-52db-46bb-9ebe-04fd7623b22d",
            "update": {
              "sessionUpdate": "turn_completed",
              "stop_reason": "end_turn",
              "elapsed_ms": 5717,
              "usage": {
                "inputTokens": 19877,
                "outputTokens": 32,
                "totalTokens": 19909,
                "cachedReadTokens": 2560,
                "cacheCreationTokens": 0,
                "reasoningTokens": 31
              }
            }
          }
        }
      ],
      "promptResult": {
        "stopReason": "end_turn",
        "_meta": {
          "sessionId": "69246538-52db-46bb-9ebe-04fd7623b22d",
          "totalTokens": 19909,
          "modelId": "grok-4.7",
          "inputTokens": 19877,
          "outputTokens": 32,
          "cachedReadTokens": 2560,
          "reasoningTokens": 31,
          "usage": {
            "inputTokens": 19877,
            "outputTokens": 32,
            "totalTokens": 19909,
            "cachedReadTokens": 2560,
            "cacheCreationTokens": 0,
            "reasoningTokens": 31,
            "modelCalls": 1,
            "numTurns": 1,
            "modelUsage": {
              "grok-4.7": {
                "inputTokens": 19877,
                "outputTokens": 32,
                "totalTokens": 19909,
                "cachedReadTokens": 2560,
                "cacheCreationTokens": 0,
                "reasoningTokens": 31
              }
            }
          }
        }
      },
      "expected": {
        "contextUsed": 19909,
        "contextWindow": 256000,
        "costSource": "catalogEstimate",
        "totalCostUsd": 0.036106,
        "displayCost": "$0.036 (OR)",
        "models": [
          {
            "model": "grok-4.7",
            "freshInput": 17317,
            "output": 32,
            "cacheRead": 2560,
            "cacheWrite": 0,
            "costUsd": 0.036106
          }
        ]
      }
    },
    {
      "name": "muse-acp",
      "description": "Sends only context usage_update over ACP; token breakdown read from ~/.local/share/muse/sessions/YYYY/MM/DD/<sessionId>/session.jsonl",
      "initializeResult": {
        "protocolVersion": 1,
        "agentInfo": { "name": "muse", "version": "1.5.0" },
        "agentCapabilities": {}
      },
      "sessionNewResult": {
        "sessionId": "01a287a0-78bb-7ca3-943a-12720d78137b",
        "configOptions": [
          {
            "id": "model",
            "category": "model",
            "type": "select",
            "currentValue": "muse-spark-1.3",
            "options": []
          }
        ]
      },
      "notifications": [
        {
          "method": "session/update",
          "params": {
            "sessionId": "01a287a0-78bb-7ca3-943a-12720d78137b",
            "update": {
              "sessionUpdate": "usage_update",
              "used": 36807,
              "size": 1007997,
              "_meta": { "dev.muse": { "pressure": "normal" } }
            }
          }
        }
      ],
      "promptResult": {
        "stopReason": "end_turn"
      },
      "museSessionJsonlLines": [
        {
          "sequence": 42,
          "payload": { "event": { "kind": "goal_usage_attribution" } }
        },
        {
          "sequence": 43,
          "payload": {
            "event": {
              "kind": "model_completed",
              "model": "muse-spark-1.3",
              "duration_ms": 2968,
              "estimated_prompt_tokens": 36020,
              "finish_reason": "tool_calls",
              "usage": {
                "input_tokens": 35727,
                "output_tokens": 147,
                "cache_read_tokens": 0,
                "cached_tokens": 0,
                "cache_write_tokens": 0,
                "reasoning_tokens": 23
              }
            }
          }
        },
        {
          "sequence": 75,
          "payload": {
            "event": {
              "kind": "model_completed",
              "model": "muse-spark-1.3",
              "duration_ms": 2857,
              "estimated_prompt_tokens": 36807,
              "finish_reason": "stop",
              "usage": {
                "input_tokens": 36551,
                "output_tokens": 134,
                "cache_read_tokens": 35697,
                "cached_tokens": 35697,
                "cache_write_tokens": 0,
                "reasoning_tokens": 7
              }
            }
          }
        }
      ],
      "expected": {
        "contextUsed": 36807,
        "contextWindow": 1007997,
        "costSource": "catalogEstimate",
        "lastSequence": 75,
        "totalCostUsd": 0.05227505,
        "displayCost": "$0.052 (OR)",
        "models": [
          {
            "model": "muse-spark-1.3",
            "freshInput": 36581,
            "output": 281,
            "cacheRead": 35697,
            "cacheWrite": 0,
            "costUsd": 0.05227505
          }
        ]
      }
    }
  ]
}
```

Если разработчик Orca напишет тесты поверх этого JSON (прогнав `modelLookupCases` и все 7 кейсов из `agentFixtures` с проверкой `freshInput`, `output`, `cacheRead`, `cacheWrite`, `totalCostUsd`, `costSource` и `contextWindow`), то сразу покроет все реальные диалекты ACP без риска задвоить кэш или сломать мультимодельные ходы.
