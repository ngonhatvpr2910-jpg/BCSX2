import type { ProductionLog, ProductDefinition } from './types';
import { getProductModelCode, isMockupProductInfo, canonicalizeHourlyActuals } from './appUtils';
import { normalizeScopeKey } from './remainingCalc';

export type ReportDuplicate = { date: string; model: string; lineId: string; keptId: string; ignoredId: string; quantity: number; equivalent: number; reason: string; timingConflict: boolean };
const normalizedText = (s?: string) => String(s || '').normalize('NFC').toUpperCase().trim();
const positiveSlots = (l: ProductionLog) => Object.entries(canonicalizeHourlyActuals(l.hourlyActuals)).filter(([,v])=>Number(v)>0).sort(([a],[b])=>a.localeCompare(b));
const countSlots = (l: ProductionLog) => positiveSlots(l).reduce((sum,[,v])=>sum+Number(v),0);
const supportedModel = (l: ProductionLog, product?: ProductDefinition) => {
  // Prefer the explicit recorded model, not an inconsistent old catalogue ID.
  const nameModel = getProductModelCode(l.productName || '');
  const codeModel = product ? getProductModelCode(product.name, product.code) : '';
  const model = /^(?:SHA|SHB|SHD|MMB|MMBB|APB|MH)[A-Z0-9-]+$/.test(nameModel) ? nameModel : codeModel;
  return /^(?:SHA|SHB|SHD|MMB|MMBB|APB|MH)[A-Z0-9-]+$/.test(model) ? model : '';
};
const validCatalogue = (l: ProductionLog, p?: ProductDefinition) => !!p && p.group === l.productGroup && supportedModel(l,p) === getProductModelCode(p.name,p.code) && isMockupProductInfo(l.productName) === isMockupProductInfo(p.name,p.code);
const exactHours = (a: ProductionLog,b: ProductionLog) => {
  const x=positiveSlots(a),y=positiveSlots(b);
  return x.length>0 && JSON.stringify(x)===JSON.stringify(y) && countSlots(a)===a.actualUnits && countSlots(b)===b.actualUnits;
};

/** A report-only reconciliation. No changes to the original journal or catalogue.
 * Distinct LSX, shifts, physical lines and mock-up vs finished goods stay distinct.
 * A legacy/invalid identity must have a valid catalogue counterpart and the same daily quantity.
 * Exact hourly evidence is required for wrong-group records. When a retired alias has equal
 * daily quantity/factor but changed slot allocation, count the daily quantity once and flag timing.
 * Other ambiguous rows stay visible and are not silently merged.
 */
export function auditProductionLogsForReport(rows: ProductionLog[], products: ProductDefinition[]): { rows: ProductionLog[]; duplicates: ReportDuplicate[] } {
  const catalogue=new Map(products.map(p=>[p.id,p]));
  const groups=new Map<string,ProductionLog[]>();
  for(const l of rows){
    const p=catalogue.get(l.productId),model=supportedModel(l,p);
    if(!model || !l.date || !l.lineId || !l.shift || !(l.actualUnits>0)) continue;
    const key=JSON.stringify([l.date,l.shift,l.lineId,l.productGroup,model,isMockupProductInfo(l.productName,p?.code),normalizeScopeKey(l as any)]);
    const list=groups.get(key)||[]; list.push(l); groups.set(key,list);
  }
  const ignored=new Set<string>(); const duplicates:ReportDuplicate[]=[];
  for(const list of groups.values()){
    if(list.length<2) continue;
    const canonical=list.filter(l=>validCatalogue(l,catalogue.get(l.productId)));
    // Two valid current identities can mean different orders. Never choose by quantity alone.
    if(canonical.length!==1) continue;
    const keep=canonical[0];
    for(const old of list){
      if(old.id===keep.id || old.productId===keep.productId || ignored.has(old.id)) continue;
      if(old.actualUnits!==keep.actualUnits || validCatalogue(old,catalogue.get(old.productId))) continue;
      const p=catalogue.get(old.productId); const hoursEqual=exactHours(old,keep);
      const retiredAlias=!p && normalizedText(old.productName).includes(supportedModel(keep,catalogue.get(keep.productId))) && old.equivalentFactor===keep.equivalentFactor && old.equivalentProducts===keep.equivalentProducts && countSlots(old)===old.actualUnits && countSlots(keep)===keep.actualUnits;
      if(!hoursEqual && !retiredAlias) continue;
      if(p && p.group!==keep.productGroup && !hoursEqual) continue;
      ignored.add(old.id);
      duplicates.push({date:old.date,model:supportedModel(keep,catalogue.get(keep.productId)),lineId:old.lineId,keptId:keep.id,ignoredId:old.id,quantity:old.actualUnits,equivalent:old.equivalentProducts,reason:p && p.group!==keep.productGroup?'ID sai nhóm, sản lượng từng giờ trùng':hoursEqual?'ID cũ/mới, sản lượng từng giờ trùng':'ID cũ/mới, tổng ngày trùng; phân bổ giờ khác',timingConflict:!hoursEqual});
    }
  }
  return {rows:rows.filter(l=>!ignored.has(l.id)),duplicates};
}
