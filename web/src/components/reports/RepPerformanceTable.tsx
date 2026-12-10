import type { RepCredit } from '../../../../app/src/numbers/lib/show-report';
import {
  averageWrittenSale,
  cancellationPercentage,
  formatPercent,
  formatRational,
  formatRationalCents,
  reduceRational,
  UNAVAILABLE_VALUE,
} from '../../../../app/src/numbers/lib/show-report';
import { downloadTextFile, toCsv } from '../../../../app/src/numbers/lib/financial-export';

function closeLabel(part: RepCredit['deals'], whole: RepCredit['tours']): string {
  if (whole.n === 0) return UNAVAILABLE_VALUE;
  return formatPercent(part, whole);
}

function pctOfTours(part: RepCredit['tours'], whole: RepCredit['tours']): string {
  if (whole.n === 0) return '0.0%';
  return formatPercent(part, whole);
}

function rateNumber(part: RepCredit['deals'], whole: RepCredit['tours']): number {
  if (whole.n === 0) return 0;
  return (part.n * whole.d * 100) / (part.d * whole.n);
}

export default function RepPerformanceTable({
  title,
  reps,
  officeStatus,
}: {
  title: string;
  reps: readonly RepCredit[];
  officeStatus: 'ready' | 'unavailable';
}) {
  if (reps.length === 0) {
    return (
      <section className="card">
        <header className="card-head"><h2>{title}</h2></header>
        <div className="card-body"><p className="muted small">No data yet</p></div>
      </section>
    );
  }

  const sorted = [...reps].sort((a, b) => rateNumber(b.deals, b.tours) - rateNumber(a.deals, a.tours));

  function exportCsv() {
    const headers = [
      'Name', 'Total Tours', 'Sold', 'CXL', 'CXL%', 'YES%', 'POP%', 'NQ%', 'Close%', 'Avg/Sale',
      'YES Close%', 'YES Deals', 'POP Close%', 'POP Deals', 'Collected', 'Avg Paid/YES', 'Avg Paid/All',
    ];
    const rows = sorted.map((rep) => {
      const paidAvgYes = rep.yesTours.n === 0 ? null : reduceRational(rep.paidSales.n, rep.yesTours.n);
      const paidAvgAll = rep.tours.n === 0 ? null : reduceRational(rep.paidSales.n, rep.tours.n);
      const avgSale = averageWrittenSale(rep);
      return [
        rep.name,
        formatRational(rep.tours),
        formatRational(rep.paidDeals),
        formatRational(rep.canceledDeals),
        officeStatus === 'ready' ? (cancellationPercentage(rep) ?? '0.0%') : UNAVAILABLE_VALUE,
        pctOfTours(rep.yesTours, rep.tours),
        pctOfTours(rep.popTours, rep.tours),
        pctOfTours(rep.nqTours, rep.tours),
        closeLabel(rep.deals, rep.tours),
        avgSale ? formatRationalCents(avgSale) : '',
        closeLabel(rep.yesDeals, rep.yesTours),
        formatRational(rep.yesDeals),
        closeLabel(rep.popDeals, rep.popTours),
        formatRational(rep.popDeals),
        officeStatus === 'ready' ? formatRationalCents(rep.paidSales) : UNAVAILABLE_VALUE,
        officeStatus === 'ready' && paidAvgYes ? formatRationalCents(paidAvgYes) : '',
        officeStatus === 'ready' && paidAvgAll ? formatRationalCents(paidAvgAll) : '',
      ];
    });
    downloadTextFile(`${title.toLowerCase().replace(/\s+/g, '_')}.csv`, toCsv(headers, rows));
  }

  return (
    <section className="card perf-card">
      <header className="card-head">
        <h2>{title}</h2>
        <div className="actions print-hide">
          <button className="btn btn-ghost btn-sm" type="button" onClick={exportCsv}>Export CSV</button>
          <button className="btn btn-ghost btn-sm" type="button" onClick={() => window.print()}>Print</button>
        </div>
      </header>
      <div className="card-body flush">
        <div className="table-wrap">
          <table className="perf-table">
            <thead>
              <tr className="perf-group">
                <th rowSpan={2} className="sticky-col border-r">Name</th>
                <th colSpan={4} className="center border-r">Tours</th>
                <th colSpan={3} className="center border-r">Tour Type %</th>
                <th colSpan={2} className="center border-r">Overall</th>
                <th colSpan={2} className="center border-r">Qualified (YES)</th>
                <th colSpan={2} className="center border-r">Pay on Purchase (POP)</th>
                <th className="center border-r">Payment</th>
                <th colSpan={2} className="center">Avg Paid</th>
              </tr>
              <tr className="perf-sub">
                <th className="center">Total</th>
                <th className="center">Sold</th>
                <th className="center">CXL</th>
                <th className="center border-r">CXL%</th>
                <th className="center">YES%</th>
                <th className="center">POP%</th>
                <th className="center border-r">NQ%</th>
                <th className="center">Close%</th>
                <th className="right border-r">Avg/Sale</th>
                <th className="center">Close%</th>
                <th className="right border-r">Deals</th>
                <th className="center">Close%</th>
                <th className="right border-r">Deals</th>
                <th className="right border-r">Collected</th>
                <th className="right">/ YES Tours</th>
                <th className="right">/ All Tours</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((rep) => {
                const closeAll = closeLabel(rep.deals, rep.tours);
                const closeYes = closeLabel(rep.yesDeals, rep.yesTours);
                const closePop = closeLabel(rep.popDeals, rep.popTours);
                const avgSale = averageWrittenSale(rep);
                const paidAvgYes = rep.yesTours.n === 0 ? null : reduceRational(rep.paidSales.n, rep.yesTours.n);
                const paidAvgAll = rep.tours.n === 0 ? null : reduceRational(rep.paidSales.n, rep.tours.n);
                const cxl = cancellationPercentage(rep);
                const closeNum = rateNumber(rep.deals, rep.tours);
                const yesCloseNum = rateNumber(rep.yesDeals, rep.yesTours);
                const popCloseNum = rateNumber(rep.popDeals, rep.popTours);

                return (
                  <tr key={rep.name}>
                    <td className="sticky-col border-r name-cell">{rep.name}</td>
                    <td className="center">{formatRational(rep.tours)}</td>
                    <td className="center">{formatRational(rep.paidDeals)}</td>
                    <td className="center">
                      {rep.canceledDeals.n > 0 ? (
                        <span className="badge badge-red">{formatRational(rep.canceledDeals)}</span>
                      ) : (
                        <span className="muted">0</span>
                      )}
                    </td>
                    <td className="center border-r">
                      <span className={`badge ${cxl && cxl !== '0.0%' ? 'badge-red' : 'badge-grey'}`}>
                        {officeStatus === 'ready' ? (cxl ?? '0.0%') : UNAVAILABLE_VALUE}
                      </span>
                    </td>
                    <td className="center"><span className="badge badge-blue">{pctOfTours(rep.yesTours, rep.tours)}</span></td>
                    <td className="center"><span className="badge badge-green">{pctOfTours(rep.popTours, rep.tours)}</span></td>
                    <td className="center border-r"><span className="badge badge-amber">{pctOfTours(rep.nqTours, rep.tours)}</span></td>
                    <td className="center">
                      <span className={`badge ${closeNum >= 20 ? 'badge-green' : 'badge-amber'}`}>{closeAll}</span>
                    </td>
                    <td className="right border-r mono">{avgSale ? formatRationalCents(avgSale) : '—'}</td>
                    <td className="center">
                      <span className={`badge ${yesCloseNum >= 20 ? 'badge-green' : 'badge-amber'}`}>{closeYes}</span>
                    </td>
                    <td className="right border-r mono">{formatRational(rep.yesDeals)}</td>
                    <td className="center">
                      <span className={`badge ${popCloseNum >= 20 ? 'badge-green' : 'badge-amber'}`}>{closePop}</span>
                    </td>
                    <td className="right border-r mono">{formatRational(rep.popDeals)}</td>
                    <td className="right border-r mono">
                      {officeStatus === 'ready' ? formatRationalCents(rep.paidSales) : UNAVAILABLE_VALUE}
                    </td>
                    <td className="right mono">
                      {officeStatus === 'ready' && paidAvgYes ? formatRationalCents(paidAvgYes) : '—'}
                    </td>
                    <td className="right mono">
                      {officeStatus === 'ready' && paidAvgAll ? formatRationalCents(paidAvgAll) : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
