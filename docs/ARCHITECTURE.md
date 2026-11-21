# Архитектура «Светоча»

Движок состоит из общего ядра `src/domain/engine`, сценариев `src/application/engine`, портов и адаптеров `src/infrastructure`. Игра состоит из правил `src/domain/game`, сценариев `src/application/game` и данных `content/`. Оверлеи и меню живут в `src/presentation`. `src/main.ts` связывает реализацию портов со сценариями и интерфейсом.

## Зависимости

| Слой | Разрешённые слои для импорта |
| --- | --- |
| `domain/engine` | `domain/engine` |
| `domain/game` | `domain` |
| `application` | `domain`, `application` |
| `infrastructure` | `domain`, `application`, `infrastructure` |
| `presentation` | `domain`, `application`, `presentation` |
| `main.ts` | Все слои |

`uv run --frozen tools/check_boundaries.py` просматривает TS- и JS-модули в `src/`, разрешает относительные пути и алиасы и сверяет слои с таблицей. Проверка учитывает реэкспорты, импорты ради побочного эффекта и динамические импорты со строковыми литералами. Она также проверяет браузерные глобали в `domain` и `application` и наличие runtime-зависимостей в `package.json`. В диагностике указаны файл, строка и нарушенное правило.

## Горячий путь

В рендере и шаге симуляции переиспользуем объекты и буферы. DTO на границах слоёв заранее выделяем в виде структуры массивов, например `Float32Array` и `Uint32Array`. Порты работают с кадром целиком, например один вызов `render(frame)` за кадр. Проходы и ресурсы Radiance Cascades остаются в `infrastructure/webgl2`, параметры каскадов хранятся в `domain/engine/lighting`.

## Новый порт и адаптер

1. Опиши в `src/application/ports/` интерфейс, который нужен сценарию. Используй типы из домена и application.
2. Реализуй интерфейс в подходящем каталоге `src/infrastructure/`. Зависимости от браузера остаются в адаптере.
3. Создай адаптер в `src/main.ts` и передай его сценарию через интерфейс порта. В unit-тестах используй реализацию порта в памяти.
