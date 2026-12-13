# Атрибуция

- Музыка «Пещера» и «Рассвет» создана автором в Suno (генерация ИИ). Права на треки принадлежат автору. Треки распространяются вместе с демо. Лицензия MIT применяется к коду и исключает эти треки.
- Pyodide — MPL-2.0. [Проект и лицензия](https://github.com/pyodide/pyodide/blob/main/LICENSE)
- CPython — PSF License. [Лицензия Python](https://docs.python.org/3/license.html)
- Radiance Cascades — метод Sannikov. Ringing и билинейную коррекцию описали Osborne и Sannikov. [Исходное описание метода](https://github.com/Raikiri/RadianceCascadesPaper/blob/main/out_latexmk2/RadianceCascades.pdf), [arXiv 2408.14425](https://arxiv.org/abs/2408.14425)
- Туториал по Radiance Cascades (MIT) послужил источником идей GLSL. Хост-код туториала в проекте отсутствует. [jason.today/rc](https://jason.today/rc)

## Шрифты

Интерфейс использует локальные копии шрифтов (папка `assets/fonts/`, тексты лицензий там же). Все три распространяются по [SIL Open Font License 1.1](https://openfontlicense.org/):

- **Cormorant Garamond** — Copyright 2015 The Cormorant Project Authors ([github.com/CatharsisFonts/Cormorant](https://github.com/CatharsisFonts/Cormorant)).
- **Inter** — Copyright 2016 The Inter Project Authors ([github.com/rsms/inter](https://github.com/rsms/inter)).
- **JetBrains Mono** — Copyright 2020 The JetBrains Mono Project Authors ([github.com/JetBrains/JetBrainsMono](https://github.com/JetBrains/JetBrainsMono)).

Файлы взяты из пакетов [Fontsource](https://fontsource.org/) 5.3.0 (подмножества latin и cyrillic) без изменений.

## Тестеры

Спасибо участникам ветки конкурса, которые проверили бету на своём железе (ники — с их согласия):

- **Adler** — Intel HD 620 в Firefox и Chrome, замеры пресетов, первый плейтест.

## Инструменты разработки

Claude (Anthropic) — планирование и ревью. Codex (OpenAI) — реализация и аудит. Suno — генерация музыки. Кто что делал — в README, раздел «Как сделано: люди и ИИ».

Видео прохождения записано в OpenScreen (MIT). Озвучка создана с помощью VoxCPM2 от OpenBMB (Apache 2.0).
