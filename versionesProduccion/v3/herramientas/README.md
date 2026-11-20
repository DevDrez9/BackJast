# Regenerar la referencia `api/`

`gen.py` arma los archivos de `api/` a partir de `openapi.json`. `overrides.py` tiene las respuestas de los endpoints que en Swagger no declaran un esquema de respuesta (escritas a partir del código de cada servicio); si cambia lo que devuelve uno de esos endpoints, hay que actualizarlo ahí.

Desde la raíz del proyecto:

```bash
npm run docs:openapi                                               # genera docs/openapi.json y docs/openapi.yaml
cp docs/openapi.json docs/openapi.yaml versionesProduccion/v3/
python3 versionesProduccion/v3/herramientas/gen.py versionesProduccion/v3/openapi.json versionesProduccion/v3
```

Requiere Python 3, sin dependencias.
