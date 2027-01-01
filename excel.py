import sys, json, io, zipfile, re, datetime
import xml.etree.ElementTree as ET
from xml.sax.saxutils import escape

NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
PKG = 'http://schemas.openxmlformats.org/package/2006/relationships'
def col(n):
    s = ''
    while n:
        n, r = divmod(n-1,26)
        s = chr(65+r)+s
    return s
def xml(s):
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+s
def clean(s):
    return re.sub(r'[\x00-\x08\x0b\x0c\x0e-\x1f]', '', str(s if s is not None else ''))
def export(sheets):
    out = io.BytesIO()
    with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:
        overrides = ''.join(f'<Override PartName="/xl/worksheets/sheet{i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' for i in range(1,len(sheets)+1))
        z.writestr('[Content_Types].xml',xml('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'+overrides+'</Types>'))
        z.writestr('_rels/.rels',xml(f'<Relationships xmlns="{PKG}"><Relationship Id="rId1" Type="{REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>'))
        names = ''.join(f'<sheet name="{escape(name)}" sheetId="{i}" r:id="rId{i}"/>' for i,(name,_) in enumerate(sheets,1))
        z.writestr('xl/workbook.xml',xml(f'<workbook xmlns="{NS}" xmlns:r="{REL}"><sheets>{names}</sheets></workbook>'))
        rels = ''.join(f'<Relationship Id="rId{i}" Type="{REL}/worksheet" Target="worksheets/sheet{i}.xml"/>' for i in range(1,len(sheets)+1))
        z.writestr('xl/_rels/workbook.xml.rels',xml(f'<Relationships xmlns="{PKG}">{rels}</Relationships>'))
        for i,(_,rows) in enumerate(sheets,1):
            data=[]
            for rn,row in enumerate(rows,1):
                cells=''.join(f'<c r="{col(cn)}{rn}" t="inlineStr"><is><t xml:space="preserve">{escape(clean(v))}</t></is></c>' for cn,v in enumerate(row,1))
                data.append(f'<row r="{rn}">{cells}</row>')
            z.writestr(f'xl/worksheets/sheet{i}.xml',xml(f'<worksheet xmlns="{NS}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetData>'+''.join(data)+'</sheetData></worksheet>'))
    return out.getvalue()
def parse(data):
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        infos=z.infolist()
        if len(infos)>200 or sum(x.file_size for x in infos)>32*1024*1024: raise ValueError('size')
        def read(name):
            raw=z.read(name)
            if b'<!DOCTYPE' in raw.upper() or b'<!ENTITY' in raw.upper(): raise ValueError('xml')
            return ET.fromstring(raw)
        def tag(t): return '{'+NS+'}'+t
        strings=[]
        if 'xl/sharedStrings.xml' in z.namelist():
            for si in read('xl/sharedStrings.xml').findall(tag('si')):
                strings.append(''.join(t.text or '' for t in si.iter(tag('t'))))
        wb=read('xl/workbook.xml')
        rels={r.get('Id'):r.get('Target') for r in read('xl/_rels/workbook.xml.rels') if r.get('TargetMode')!='External'}
        result={}
        for sh in wb.find(tag('sheets')):
            name=sh.get('name')
            if name not in ('기록','진행상황'): continue
            target=rels[sh.get('{'+REL+'}id')]
            path=target.lstrip('/') if target.startswith('/') else 'xl/'+target
            if not re.fullmatch(r'xl/worksheets/[a-zA-Z0-9_.-]+\.xml',path): raise ValueError('path')
            rows=[]
            for row in read(path).findall('.//'+tag('sheetData')+'/'+tag('row')):
                vals={}
                for c in row.findall(tag('c')):
                    ref=c.get('r','')
                    m=re.fullmatch(r'([A-Z]{1,2})[0-9]+',ref)
                    if not m or c.find(tag('f')) is not None: raise ValueError('formula')
                    n=0
                    for ch in m[1]: n=n*26+ord(ch)-64
                    if n>40: raise ValueError('columns')
                    t=c.get('t')
                    v=c.findtext(tag('v'),'')
                    if t=='s': v=strings[int(v)]
                    elif t=='inlineStr': v=''.join(e.text or '' for e in c.iter(tag('t')))
                    if len(v)>3000: raise ValueError('length')
                    vals[n-1]=v
                if vals: rows.append([vals.get(i,'') for i in range(max(vals)+1)])
                if len(rows)>10001: raise ValueError('rows')
            result[name]=rows
        return result

try:
    import base64
    request=json.load(sys.stdin)
    if request['mode']=='export':
        print(json.dumps({'file':base64.b64encode(export(request['sheets'])).decode()}))
    else:
        print(json.dumps({'sheets':parse(base64.b64decode(request['file'],validate=True))},ensure_ascii=False))
except Exception:
    print(json.dumps({'error':'엑셀 파일 형식을 확인하세요. 수식은 사용할 수 없습니다.'},ensure_ascii=False))
