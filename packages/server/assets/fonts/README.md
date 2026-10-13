Шрифты PDF отчётов (ADR-0030, п. 2), лицензия SIL OFL 1.1:

- `NotoSans-Regular.ttf`, `NotoSans-Bold.ttf` (статические, `hinted/ttf`) и `OFL.txt` — релиз [NotoSans-v2.015](https://github.com/notofonts/latin-greek-cyrillic/releases/tag/NotoSans-v2.015) репозитория `notofonts/latin-greek-cyrillic`.
- `NotoSansMath-Regular.ttf` (`hinted/ttf`) и `NotoSansMath-OFL.txt` — релиз [NotoSansMath-v3.000](https://github.com/notofonts/math/releases/tag/NotoSansMath-v3.000) репозитория `notofonts/math`. Запасной: знаки, которых нет в Noto Sans, — стрелки («Снаружи → Офис»), ≤ ≥ ≈ ∞, ● ■ ▲ ★.

Только `hinted/ttf`: в `unhinted` у тысячи глифов нечётная длина, а `@pdf-lib/fontkit` 1.1.1 при подмножестве
меньше 64 КБ пишет `loca` в коротком формате (смещение / 2) — глифы после нечётного съезжают, буквы в PDF пропадают.
Тест `report-pdf-renderer.spec.ts` сверяет глифы подмножества с исходным шрифтом.
