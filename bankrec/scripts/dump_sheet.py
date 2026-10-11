import sys, openpyxl, datetime
from openpyxl.worksheet.formula import ArrayFormula
path, sheet = sys.argv[1], sys.argv[2]
r0 = int(sys.argv[3]) if len(sys.argv)>3 else 1
r1 = int(sys.argv[4]) if len(sys.argv)>4 else 10**6
wb=openpyxl.load_workbook(path)
wbv=openpyxl.load_workbook(path, data_only=True)
ws=wb[sheet]; wv=wbv[sheet]
for row in ws.iter_rows(min_row=r0, max_row=min(r1, ws.max_row)):
    out=[]
    for c in row:
        v=c.value
        if v is None: continue
        if isinstance(v, ArrayFormula): v='{'+str(v.text)+'}'
        if isinstance(v, datetime.datetime): v=v.strftime('%m/%d/%Y')
        cv=wv[c.coordinate].value
        if isinstance(cv, datetime.datetime): cv=cv.strftime('%m/%d/%Y')
        s=f"{c.coordinate}={v!r}"
        if isinstance(c.value,str) and c.value.startswith('=') or isinstance(c.value, ArrayFormula): s+=f" →{cv!r}"
        out.append(s)
    if out: print(' | '.join(out))
