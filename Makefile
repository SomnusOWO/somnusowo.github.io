.PHONY: check check-site check-js check-css

MAIN_SCSS_TMP     := /tmp/somnus-main-check.scss
MAIN_CSS_TMP      := /tmp/somnus-main-check.css
LAB_CSS_TMP       := /tmp/somnus-lab-check.css
ORDERFLOW_CSS_TMP := /tmp/somnus-orderflow-check.css

check: check-site check-js check-css
	@echo "ALL CHECKS PASSED"

check-site:
	python3 scripts/check_site.py

check-js:
	node --check assets/js/_main.js lab/lab.js lab/hero.js lab/reel.js lab/thumbs.js
	test -f lab/orderflow/index.html && node -e "JSON.parse(require('fs').readFileSync('lab/orderflow/catalog.json', 'utf8'))"
	@echo "[ok] JS syntax & orderflow bundle: assets/js/_main.js lab/*.js & lab/orderflow/"

check-css:
	python3 scripts/check_site.py --emit-scss $(MAIN_SCSS_TMP)
	npx -y sass@1.32.13 --no-source-map --load-path=_sass $(MAIN_SCSS_TMP) $(MAIN_CSS_TMP)
	npx -y sass@1.32.13 --no-source-map lab/lab.css $(LAB_CSS_TMP)
	rm -f $(MAIN_SCSS_TMP) $(MAIN_CSS_TMP) $(LAB_CSS_TMP)
	@echo "[ok] SCSS/CSS compilation: assets/css/main.scss & lab/lab.css"
