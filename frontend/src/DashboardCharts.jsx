import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

const sourceColors = ["#32805d", "#dc9454", "#5685a0"];

export function PerformanceChart({ data = [], darkMode = false }) {
  const chartData = Array.isArray(data) ? data : [];
  const axisColor = darkMode ? "#9eafa3" : "#929c95";
  const gridColor = darkMode ? "#34443a" : "#edf0ed";

  return (
    <section className="panel chart-panel">
      <div className="panel-heading">
        <div>
          <h2>Ticket theo ngày</h2>
          <p>Số lượng ticket được tạo trong 7 ngày qua</p>
        </div>
        <span className="chart-period-label">7 ngày</span>
      </div>
      <div className="chart-legend">
        <span>
          <i className="legend-dot opened-dot" />
          Ticket mới
        </span>
      </div>
      <div className="dashboard-bar-chart">
        {chartData.length ? (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={chartData}
              margin={{ top: 5, right: 5, left: -20, bottom: 0 }}
            >
              <CartesianGrid
                vertical={false}
                stroke={gridColor}
                strokeDasharray="3 4"
              />
              <XAxis
                dataKey="day"
                axisLine={false}
                tickLine={false}
                tick={{ fill: axisColor, fontSize: 9 }}
              />
              <YAxis
                allowDecimals={false}
                axisLine={false}
                tickLine={false}
                tick={{ fill: axisColor, fontSize: 8 }}
              />
              <Tooltip
                cursor={{ fill: darkMode ? "#26372c" : "#f1f6f2" }}
                contentStyle={{
                  border: `1px solid ${gridColor}`,
                  borderRadius: 6,
                  fontSize: 10,
                  background: darkMode ? "#19261e" : "#fff",
                  color: darkMode ? "#e1ebe4" : "#344039",
                }}
                formatter={(value) => [`${value} ticket`, "Số lượng"]}
              />
              <Bar
                dataKey="tickets"
                fill="#32805d"
                maxBarSize={34}
                radius={[4, 4, 0, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <p className="chart-empty-state">Chưa có dữ liệu thống kê.</p>
        )}
      </div>
    </section>
  );
}

export function MessageSourceChart({ data = [], darkMode = false }) {
  const sources = (Array.isArray(data) ? data : []).map((source, index) => ({
    ...source,
    color: source.color || sourceColors[index % sourceColors.length],
  }));
  const gridColor = darkMode ? "#34443a" : "#e5ebe5";

  return (
    <section className="panel source-panel">
      <div className="panel-heading">
        <div>
          <h2>Nguồn tin nhắn</h2>
          <p>Tỷ lệ theo kênh tiếp nhận</p>
        </div>
      </div>
      <div className="source-chart-layout">
        <div className="source-pie-wrap">
          {sources.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={sources}
                  dataKey="value"
                  nameKey="name"
                  innerRadius="62%"
                  outerRadius="88%"
                  paddingAngle={3}
                  stroke="none"
                >
                  {sources.map((source) => (
                    <Cell key={source.name} fill={source.color} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{
                    border: `1px solid ${gridColor}`,
                    borderRadius: 6,
                    fontSize: 10,
                    background: darkMode ? "#19261e" : "#fff",
                    color: darkMode ? "#e1ebe4" : "#344039",
                  }}
                  formatter={(value) => [`${value}%`, "Tỷ lệ"]}
                />
              </PieChart>
            </ResponsiveContainer>
          ) : null}
          <div className="source-pie-center">
            <strong>{sources.length ? "100%" : "—"}</strong>
            <span>{sources.length ? "Tổng số" : "Chưa có dữ liệu"}</span>
          </div>
        </div>
        {sources.length > 0 ? (
          <div className="source-legend">
            {sources.map((source) => (
              <div className="source-legend-row" key={source.name}>
                <span className="source-legend-name">
                  <i style={{ backgroundColor: source.color }} />
                  {source.name}
                </span>
                <strong>{source.value}%</strong>
              </div>
            ))}
          </div>
        ) : (
          <p className="chart-empty-state">Chưa có dữ liệu kênh.</p>
        )}
      </div>
    </section>
  );
}
