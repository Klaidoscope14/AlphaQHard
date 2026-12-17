import sys
sys.stdout.reconfigure(encoding="utf-8")
import json, pathlib
ROOT = pathlib.Path(__file__).resolve().parents[2]
rows = json.load(open(ROOT/"evidence/data/raw/fact-checker/capex_facts_parsed.json"))
F = {}
for (k, v) in rows:
    tag, s, e, dims = k[0], k[1], k[2], k[3]
    mem = tuple(sorted(d[1].split(":")[-1] for d in dims))
    F[(tag, s, e, mem)] = v
def g(tag, s, e, mem=()):
    return F.get((tag, s, e, tuple(sorted(mem))), {})
TI="TechnologyAndInfrastructureExpense"; SE="SegmentExpenditureAdditionToLongLivedAssets"
print("TI FY24/9M24/FY25/9M25/TTM")
for s,e in [("2024-01-01","2024-12-31"),("2024-01-01","2024-09-30"),("2025-01-01","2025-12-31"),("2025-01-01","2025-09-30"),("2024-10-01","2025-09-30"),("2025-10-01","2026-09-30"),("2024-07-01","2024-09-30")]:
    print(s,e,"TI",g(TI,s,e),"CAPEX",g("PaymentsToAcquireProductiveAssets",s,e))
print("SE members present")
mems=sorted({(k[3],k[1],k[2]) for k in F if k[0]==SE})
for m in mems: print(m, F[(SE,m[1],m[2],m[0])])

print("=== recompute ===")
def v(tag, s, e, mem=()):
    d = g(tag, s, e, mem)
    vals = set(d.values()); assert len(vals) == 1, (tag, s, e, mem, d)
    return vals.pop()
CX="PaymentsToAcquireProductiveAssets"
Q = {"2024Q3":("2024-07-01","2024-09-30"),"2025Q1":("2025-01-01","2025-03-31"),"2025Q2":("2025-04-01","2025-06-30"),"2025Q3":("2025-07-01","2025-09-30"),
     "2026Q1":("2026-01-01","2026-03-31"),"2026Q2":("2026-04-01","2026-06-30"),"2026Q3":("2026-07-01","2026-09-30")}
def q(tag, mem, key):
    if key in Q: return v(tag, *Q[key], mem)
    if key == "2025Q4": return v(tag,"2025-01-01","2025-12-31",mem) - v(tag,"2025-01-01","2025-09-30",mem)
    if key == "2024Q4": return v(tag,"2024-01-01","2024-12-31",mem) - v(tag,"2024-01-01","2024-09-30",mem)
M = {"AWS":("AmazonWebServicesSegmentMember","OperatingSegmentsMember"),"NA":("NorthAmericaSegmentMember","OperatingSegmentsMember"),
     "INT":("InternationalSegmentMember","OperatingSegmentsMember"),"CORP":("CorporateNonSegmentMember",),"TOT":()}
keys=["2024Q4","2025Q1","2025Q2","2025Q3","2025Q4","2026Q1","2026Q2","2026Q3"]
for name,m in M.items():
    print(name,[ (k,q(SE,m,k)) for k in keys])
print("capex",[(k,q(CX,(),k)) for k in keys])
print("TI",[(k,q(TI,(),k)) for k in keys])
w1=keys[1:5]+[] ; cur=["2025Q4","2026Q1","2026Q2","2026Q3"]; prv=["2024Q4","2025Q1","2025Q2","2025Q3"]
for name,m in M.items():
    c=sum(q(SE,m,k) for k in cur); p=sum(q(SE,m,k) for k in prv); print(name,"TTM",c,p,round(100*(c/p-1),1))
c=sum(q(TI,(),k) for k in cur); p=sum(q(TI,(),k) for k in prv); print("TI TTM",c,p,round(100*(c/p-1),1))
c=sum(q(CX,(),k) for k in cur); p=sum(q(CX,(),k) for k in prv); print("CX TTM",c,p,round(100*(c/p-1),1))
print("AWS share cur",178924/242167, 83052/125699)
print("ratio", q(CX,(),"2024Q4")/q(TI,(),"2024Q4"), q(CX,(),"2026Q3")/q(TI,(),"2026Q3"))
print("growth", q(SE,M["AWS"],"2026Q3")/q(SE,M["AWS"],"2024Q4"), q(SE,M["INT"],"2026Q3")/q(SE,M["INT"],"2025Q3")-1,q(SE,M["NA"],"2026Q3")/q(SE,M["NA"],"2025Q3")-1)
for name in M: print(name, "2026Q3/2024Q4", q(SE,M[name],"2026Q3")/q(SE,M[name],"2024Q4"))
