# Respuestas escritas a mano para endpoints que en Swagger no declaran un esquema.
# Desde v3 todos los endpoints declaran su respuesta (src/swagger/responses-front.ts),
# así que este diccionario está vacío. Si alguna vez falta un esquema, agregarlo aquí:
#   "GET /ruta/{id}": {"status": 200, "body": {...}, "note": "texto opcional"}
OVERRIDES = {}
