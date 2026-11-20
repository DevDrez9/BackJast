"""Genera la referencia de la API (Markdown) desde openapi.json + overrides."""
import json, os, re, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from overrides import OVERRIDES  # noqa: E402

# Uso: python3 gen.py <openapi.json> <carpeta de salida>
SPEC = json.load(open(sys.argv[1] if len(sys.argv) > 1 else 'openapi.json'))
S = SPEC['components']['schemas']
OUT = sys.argv[2] if len(sys.argv) > 2 else '.'
os.makedirs(os.path.join(OUT, 'api'), exist_ok=True)

TAG_FILES = {
    'Auth': ('01-auth', 'Autenticación'),
    'Users': ('02-usuarios', 'Usuarios'),
    'Users - Direcciones': ('03-direcciones', 'Direcciones de entrega'),
    'Users - Favoritos': ('27-favoritos', 'Favoritos'),
    'Users - Dispositivos (push)': ('28-dispositivos-push', 'Dispositivos para notificaciones push'),
    'Categories': ('04-categorias', 'Categorías'),
    'Products': ('05-productos', 'Productos'),
    'Offers': ('06-ofertas', 'Ofertas'),
    'Stores': ('07-tiendas', 'Tiendas'),
    'Stores - Encargados': ('08-encargados', 'Encargados de tienda'),
    'Storage': ('09-archivos', 'Archivos (storage)'),
    'Home': ('10-portada', 'Portada'),
    'Analytics': ('11-vistas', 'Vistas (analytics)'),
    'Cart': ('12-carrito', 'Carrito'),
    'Orders': ('13-ordenes', 'Órdenes y pagos'),
    'Payments - QR vencidos': ('14-qr-vencidos', 'QR vencidos (usuario)'),
    'Payments': ('15-liquidaciones', 'Liquidaciones al vendedor'),
    'Delivery (repartidores)': ('16-repartidor', 'Repartidor'),
    'Chat': ('17-chat', 'Chat (REST)'),
    'Reviews': ('18-resenas', 'Reseñas'),
    'Notifications': ('19-notificaciones', 'Notificaciones'),
    'Featured (destacados pagados)': ('20-destacados', 'Destacados pagados (tienda)'),
    'Admin & Support': ('21-soporte', 'Soporte y disputas'),
    'Admin Panel': ('22-admin', 'Panel de administración'),
    'Admin - Delivery': ('23-admin-delivery', 'Admin: logística'),
    'Admin - Destacados': ('24-admin-destacados', 'Admin: destacados'),
    'Admin - Pagos': ('25-admin-pagos', 'Admin: verificación de pagos'),
    'Health': ('26-salud', 'Salud del servicio'),
    # v4 (2026-10-13/14)
    'Zonas de reparto': ('29-zonas', 'Zonas de reparto'),
    'Mapas': ('30-mapas', 'Configuración de mapas'),
    'Planes': ('31-planes', 'Planes (público)'),
    'Planes (tienda)': ('32-mi-suscripcion', 'Mi suscripción (tienda)'),
    'Custodia QR': ('33-custodia-qr', 'Custodia QR: etiquetas, QR de entrega, escaneo y rastreo'),
    'Delivery - rutas (repartidor)': ('34-rutas-repartidor', 'Rutas del repartidor estándar'),
    'Depósito (operador)': ('35-deposito', 'Depósito (operador)'),
    'Identidad (rostro + carnet)': ('36-identidad', 'Verificación de identidad'),
    'Registro de repartidores': ('37-registro-repartidor', 'Registro de repartidores'),
    'Admin · Zonas de reparto': ('38-admin-zonas', 'Admin: zonas de reparto'),
    'Admin - Depósitos y rutas': ('39-admin-depositos-rutas', 'Admin: depósitos, rutas y mapa'),
    'Admin - Planes': ('40-admin-planes', 'Admin: planes y suscripciones'),
    'Admin - Identidad y repartidores': ('41-admin-identidad', 'Admin: identidad y solicitudes de repartidor'),
}
TAG_DESC = {t['name']: t.get('description', '') for t in SPEC.get('tags', [])}


def ref_name(ref):
    return ref.split('/')[-1]


def resolve(schema):
    if not schema:
        return {}
    if '$ref' in schema:
        return S[ref_name(schema['$ref'])]
    if 'allOf' in schema and len(schema['allOf']) == 1:
        merged = dict(resolve(schema['allOf'][0]))
        for k, v in schema.items():
            if k != 'allOf':
                merged[k] = v
        return merged
    return schema


def type_str(schema):
    if not schema:
        return 'any'
    if '$ref' in schema:
        n = ref_name(schema['$ref'])
        return f'[{n}](esquemas.md#{n.lower()})'
    if 'allOf' in schema and len(schema['allOf']) == 1:
        return type_str(schema['allOf'][0])
    if 'oneOf' in schema:
        return ' \\| '.join(type_str(x) for x in schema['oneOf'])
    t = schema.get('type')
    if t == 'array':
        return type_str(schema.get('items', {})) + '[]'
    if 'enum' in schema:
        return ' \\| '.join(f'`{e}`' for e in schema['enum'])
    fmt = schema.get('format')
    if fmt == 'binary':
        return 'archivo'
    if fmt == 'date-time':
        return 'string (fecha ISO)'
    return t or 'object'


def example_of(schema, depth=0):
    schema = schema or {}
    if '$ref' in schema:
        if depth > 4:
            return {}
        return example_of(S[ref_name(schema['$ref'])], depth + 1)
    if 'allOf' in schema:
        out = {}
        for part in schema['allOf']:
            ex = example_of(part, depth + 1)
            if isinstance(ex, dict):
                out.update(ex)
            else:
                return ex
        return out
    if 'example' in schema:
        return schema['example']
    if 'oneOf' in schema:
        return example_of(schema['oneOf'][0], depth + 1)
    t = schema.get('type')
    if 'enum' in schema:
        return schema['enum'][0]
    if t == 'array':
        return [example_of(schema.get('items', {}), depth + 1)]
    if t == 'object' or 'properties' in schema:
        props = schema.get('properties', {})
        out = {}
        for k, v in props.items():
            ex = example_of(v, depth + 1)
            if ex == 'string' and (k == 'id' or k.endswith('Id')):
                ex = '3f1c2a9e-8b7d-4c6e-9a1f-2b3c4d5e6f70'
            elif ex == 'string' and (k.endswith('Url') or k.endswith('Urls')):
                ex = 'https://cdn.ejemplo.com/archivo.webp'
            out[k] = ex
        return out
    if schema.get('nullable'):
        return None
    if t == 'string':
        if schema.get('format') == 'date-time':
            return '2026-10-02T15:00:00.000Z'
        if schema.get('format') == 'binary':
            return '<archivo>'
        return 'string'
    if t in ('number', 'integer'):
        return 0
    if t == 'boolean':
        return True
    return None


def clean(text):
    return (text or '').replace('|', '\\|').replace('\n', ' ').strip()


def fields_table(schema, title_req=True):
    sch = resolve(schema)
    props = sch.get('properties', {})
    if not props:
        return ''
    req = set(sch.get('required', []))
    rows = ['| Campo | Tipo | Obligatorio | Descripción |', '|---|---|---|---|']
    for name, p in props.items():
        desc = clean(p.get('description', ''))
        extras = []
        if 'default' in p:
            extras.append(f'por defecto `{json.dumps(p["default"], ensure_ascii=False)}`')
        for k, label in (('minimum', 'mín.'), ('maximum', 'máx.'), ('minLength', 'largo mín.'), ('maxLength', 'largo máx.')):
            if k in p:
                extras.append(f'{label} {p[k]}')
        if p.get('nullable'):
            extras.append('puede ser `null`')
        if extras:
            desc = (desc + ' — ' if desc else '') + ', '.join(extras)
        rows.append(f'| `{name}` | {type_str(p)} | {"sí" if name in req else "no"} | {desc} |')
    return '\n'.join(rows)


def jblock(obj):
    return '```json\n' + json.dumps(obj, indent=2, ensure_ascii=False) + '\n```'


def anchor(method, path):
    return re.sub(r'[^a-z0-9]+', '-', f'{method} {path}'.lower()).strip('-')


def errors_section(responses):
    out = []
    for code, r in sorted(responses.items()):
        if code.startswith('2'):
            continue
        desc = r.get('description', '')
        items = [x.strip().lstrip('•').strip() for x in desc.split('\n') if x.strip()]
        if not items:
            continue
        out.append(f'- **{code}**: ' + ' · '.join(f'`{i}`' if not i.startswith('Error de validación') else i for i in items))
    return '\n'.join(out)


index_rows = {}
ops_by_tag = {}
for path, ops in SPEC['paths'].items():
    for method, op in ops.items():
        tag = (op.get('tags') or ['Otros'])[0]
        ops_by_tag.setdefault(tag, []).append((method.upper(), path, op))

missing_tags = [t for t in ops_by_tag if t not in TAG_FILES]
assert not missing_tags, missing_tags

ACCESS_RE = re.compile(r'\*\*Acceso:\*\*\s*(.*?)(?:\n\n|$)', re.S)
LIMIT_RE = re.compile(r'\*\*Rate limit:\*\*\s*(.*?)(?:\n\n|$)', re.S)

for tag, ops in ops_by_tag.items():
    fname, title = TAG_FILES[tag]
    lines = [f'# {title}', '']
    if TAG_DESC.get(tag):
        lines += [TAG_DESC[tag] + '.', '']
    lines += ['| Método | Ruta | Acceso | Qué hace |', '|---|---|---|---|']
    entries = []
    for method, path, op in ops:
        desc = op.get('description', '')
        m = ACCESS_RE.search(desc)
        access = m.group(1).strip() if m else ''
        access_short = access.replace('requiere `Authorization: Bearer <accessToken>`', 'JWT').replace('público (sin token).', 'Público').rstrip('.')
        lines.append(f'| `{method}` | [`{path}`](#{anchor(method, path)}) | {clean(access_short)} | {clean(op.get("summary", ""))} |')
        index_rows.setdefault(tag, []).append((method, path, access_short, op.get('summary', ''), fname))
        entries.append((method, path, op, desc))
    lines.append('')

    for method, path, op, desc in entries:
        lines += ['---', '', f'<a id="{anchor(method, path)}"></a>', '', f'## `{method} {path}`', '', f'**{op.get("summary", "")}**', '']
        body_desc = LIMIT_RE.sub('', ACCESS_RE.sub('', desc)).strip()
        m = ACCESS_RE.search(desc)
        lm = LIMIT_RE.search(desc)
        if m:
            lines += [f'- **Acceso:** {m.group(1).strip()}']
        if lm:
            lines += [f'- **Rate limit:** {lm.group(1).strip()}']
        lines.append('')
        if body_desc:
            lines += [body_desc, '']

        params = op.get('parameters', [])
        if params:
            lines += ['### Parámetros', '', '| Nombre | En | Tipo | Obligatorio | Descripción |', '|---|---|---|---|---|']
            for p in params:
                where = {'path': 'ruta', 'query': 'query', 'header': 'header'}.get(p['in'], p['in'])
                lines.append(f'| `{p["name"]}` | {where} | {type_str(p.get("schema", {}))} | {"sí" if p.get("required") else "no"} | {clean(p.get("description", ""))} |')
            lines.append('')

        rb = op.get('requestBody')
        if rb:
            ctype, content = next(iter(rb['content'].items()))
            schema = content.get('schema', {})
            lines += [f'### Body (`{ctype}`)', '']
            tbl = fields_table(schema)
            if tbl:
                lines += [tbl, '']
            if ctype == 'application/json':
                lines += ['Ejemplo:', '', jblock(example_of(schema)), '']

        key = f'{method} {path}'
        ok = [(c, r) for c, r in op['responses'].items() if c.startswith('2')]
        has_schema = any(r.get('content', {}).get('application/json', {}).get('schema') for _, r in ok)
        if key in OVERRIDES and not has_schema:
            ov = OVERRIDES[key]
            lines += [f'### Respuesta `{ov["status"]}`', '', jblock(ov['body']), '']
            if ov.get('note'):
                lines += [ov['note'], '']
        elif ok:
            code, r = ok[0]
            content = r.get('content', {}).get('application/json')
            lines += [f'### Respuesta `{code}`', '']
            if content and content.get('schema'):
                sch = content['schema']
                lines += [f'Tipo: {type_str(sch)}', '']
                ex = content.get('example') or example_of(sch)
                lines += [jblock(ex), '']
            elif r.get('description'):
                lines += [r['description'], '']
        else:
            lines += ['### Respuesta', '', 'Sin cuerpo relevante.', '']

        errs = errors_section(op['responses'])
        if errs:
            lines += ['### Errores', '', errs, '']

    open(os.path.join(OUT, 'api', fname + '.md'), 'w').write('\n'.join(lines).rstrip() + '\n')

# Esquemas
lines = ['# Esquemas (modelos de request y response)', '',
         'Todos los objetos que aparecen en la referencia. Los montos llegan como **string** decimal (`"120.5"`) y se envían como **number**.', '']
for name in sorted(S):
    sch = S[name]
    lines += [f'<a id="{name.lower()}"></a>', '', f'## {name}', '']
    if sch.get('description'):
        lines += [sch['description'], '']
    tbl = fields_table({'$ref': f'#/components/schemas/{name}'})
    lines += [tbl if tbl else '_Sin campos documentados._', '']
open(os.path.join(OUT, 'api', 'esquemas.md'), 'w').write('\n'.join(lines))

# Índice de la API
total = sum(len(v) for v in index_rows.values())
lines = ['# Referencia de la API — índice', '',
         f'{total} endpoints agrupados por módulo. Cada archivo detalla, por endpoint: acceso (rol), parámetros, body con ejemplo, respuesta con ejemplo y errores con el mensaje exacto.', '',
         'Base URL en desarrollo: `http://localhost:4000` (sin prefijo `/api`). Swagger interactivo: `GET /api/docs` · OpenAPI: [`../openapi.json`](../openapi.json).', '']
for tag in TAG_FILES:
    if tag not in index_rows:
        continue
    fname, title = TAG_FILES[tag]
    lines += [f'## [{title}]({fname}.md)', '', '| Método | Ruta | Acceso | Qué hace |', '|---|---|---|---|']
    for method, path, access, summary, f in index_rows[tag]:
        lines.append(f'| `{method}` | [`{path}`]({f}.md#{anchor(method, path)}) | {clean(access)} | {clean(summary)} |')
    lines.append('')
lines += ['## Otros', '', '- [Esquemas de request y response](esquemas.md)', '']
open(os.path.join(OUT, 'api', 'README.md'), 'w').write('\n'.join(lines))
print('ok', total)
