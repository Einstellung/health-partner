# Third-Party Notices

This project includes data and components from the following open-source and public-domain sources.

## 1. Claude Cook (`rainbrot/claude-cook`)

The culinary reference guides in `skills/cooking/references/` (except `meal-planning.md`, which is fused with Health Partner workflows), the offline USDA nutrition scripts in `skills/cooking/scripts/cooking.py` and `skills/cooking/scripts/nutrition.py`, and the bundled TSV corpus in `skills/cooking/data/` are derived from [rainbrot/claude-cook](https://github.com/rainbrot/claude-cook) under the MIT License:

```text
MIT License

Copyright (c) 2026 Ishaan Sethi

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 2. USDA FoodData Central & Retention Factors

- U.S. Department of Agriculture, Agricultural Research Service. **FoodData Central** (SR Legacy 2018-04, Foundation Foods 2026-04-30), <https://fdc.nal.usda.gov/>. Public domain (CC0 1.0).
- U.S. Department of Agriculture, Agricultural Research Service. **USDA Table of Nutrient Retention Factors, Release 6** (2007). Public domain. See `skills/cooking/data/SOURCE.md` for full table provenance.

## 3. USDA FSIS FoodKeeper

- U.S. Department of Agriculture, Food Safety and Inspection Service. **FSIS FoodKeeper Data**, <https://catalog.data.gov/dataset/fsis-foodkeeper-data>. Public domain (CC0 1.0). Used for shelf-life and cold-storage limits.

## 4. Taiwan FDA Food Nutrient Database

- 衛生福利部食品藥物管理署，**食品營養成分資料集**（2026-08-27 版），依[政府資料開放授權條款－第1版](https://data.gov.tw/license)使用。
- Dataset URL: <https://data.gov.tw/dataset/8543>
- Used for Chinese/regional ingredient nutrition rows in `src/cooking/nutrition/food-table.ts`.
