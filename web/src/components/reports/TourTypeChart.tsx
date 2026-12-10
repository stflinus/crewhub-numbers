import { Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';

const COLORS = ['hsl(221, 83%, 53%)', 'hsl(160, 84%, 39%)', 'hsl(38, 92%, 50%)'];

type Slice = { name: string; value: number };

export default function TourTypeChart({ yes, pop, nq }: { yes: number; pop: number; nq: number }) {
  const data: Slice[] = [
    { name: 'Qualified (YES)', value: yes },
    { name: 'Pay on Purchase (POP)', value: pop },
    { name: 'Not Qualified (NQ)', value: nq },
  ].filter((d) => d.value > 0);
  const total = yes + pop + nq;

  if (data.length === 0) {
    return (
      <section className="card chart-card">
        <header className="card-head"><h2>Tour Types</h2></header>
        <div className="card-body"><p className="muted small">No data yet</p></div>
      </section>
    );
  }

  return (
    <section className="card chart-card">
      <header className="card-head"><h2>Tour Type Breakdown</h2></header>
      <div className="card-body">
        <div className="chart-frame">
          <ResponsiveContainer width="100%" height={250}>
            <PieChart>
              <Pie
                data={data}
                cx="50%"
                cy="50%"
                innerRadius={55}
                outerRadius={85}
                paddingAngle={4}
                dataKey="value"
                strokeWidth={0}
              >
                {data.map((_, i) => <Cell key={data[i].name} fill={COLORS[i % COLORS.length]} />)}
              </Pie>
              <Tooltip formatter={(value) => [value ?? 0, 'Tours']} />
              <Legend
                verticalAlign="bottom"
                iconType="circle"
                formatter={(value: string) => {
                  const item = data.find((d) => d.name === value);
                  const pct = total > 0 && item ? ((item.value / total) * 100).toFixed(0) : '0';
                  return `${value} (${item?.value ?? 0} • ${pct}%)`;
                }}
              />
            </PieChart>
          </ResponsiveContainer>
        </div>
      </div>
    </section>
  );
}
