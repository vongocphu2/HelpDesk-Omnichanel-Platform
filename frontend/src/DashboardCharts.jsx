import { useEffect, useState } from "react";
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
import api from "./services/api.js";

const CHANNEL_COLORS = {
  web: "#32805d",
  webform: "#32805d",
  email: "#dc9454",
  telegram: "#5685a0",
};

const SENTIMENTS = {
  positive: { label: "Hài lòng", color: "#32805d" },
  neutral: { label: "Trung tính", color: "#5685a0" },
  frustrated: { label: "Bực bội", color: "#d76f62" },
  unclassified: { label: "Chưa phân loại", color: "#a6afa9" },
};

const TOOLTIP_STYLE = {
  backgroundColor: "var(--hd-bg-surface)",
  border: "1px solid var(--hd-border-default)",
  borderRadius: 8,
  color: "var(--hd-text-primary)",
  fontSize: 12,
};

const TOOLTIP_ITEM_STYLE = {
  color: "var(--hd-text-primary)",
};

const numberFormat = new Intl.NumberFormat("vi-VN");

function formatLocalDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getDateRange(period) {
  if (period === "all") return {};

  const to = new Date();
  const from = new Date(to);
  from.setDate(from.getDate() - Number(period) + 1);
  return { from: formatLocalDate(from), to: formatLocalDate(to) };
}

function getApiErrorMessage(error) {
  const message = error.response?.data?.message;
  if (Array.isArray(message)) return message.join(". ");
  if (typeof message === "string" && message.trim()) return message;
  return "Không tải được thống kê. Vui lòng thử lại.";
}

function periodLabel(period) {
  return period === "all" ? "Toàn thời gian" : `${period} ngày gần nhất`;
}

function ChartPanel({ title, description, children, controls }) {
  return (
    <section className="panel chart-panel dashboard-chart-panel">
      <div className="panel-heading">
        <div>
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
        {controls}
      </div>
      {children}
    </section>
  );
}

function DashboardChartState({ loading, error, onRetry }) {
  if (loading) {
    return (
      <section className="panel dashboard-chart-state" role="status">
        Đang tải thống kê theo Shop...
      </section>
    );
  }

  if (error) {
    return (
      <section className="panel dashboard-chart-state dashboard-chart-error">
        <p role="alert">{error}</p>
        <button
          type="button"
          className="ticket-secondary-button"
          onClick={onRetry}
        >
          Thử tải lại
        </button>
      </section>
    );
  }

  return null;
}

function SlaChart({ sla, period, onPeriodChange }) {
  const eligible = Number(sla.eligible) || 0;
  const met = Number(sla.met) || 0;
  const missed = Math.max(eligible - met, 0);
  const rate = sla.rate_percent;
  const data = eligible
    ? [
        { name: "Đúng hạn", value: met, color: "#32805d" },
        { name: "Quá hạn", value: missed, color: "#d76f62" },
      ]
    : [];

  return (
    <ChartPanel
      title="Cam kết SLA"
      description="Tỷ lệ phản hồi đầu tiên đúng hạn"
      controls={
        <div className="dashboard-chart-controls">
          <span className="dashboard-scope-chip">Shop hiện tại</span>
          <select
            className="period-select"
            value={period}
            onChange={(event) => onPeriodChange(event.target.value)}
            aria-label="Khoảng thời gian thống kê"
          >
            <option value="7">7 ngày</option>
            <option value="30">30 ngày</option>
            <option value="90">90 ngày</option>
            <option value="all">Toàn thời gian</option>
          </select>
        </div>
      }
    >
      <div className="dashboard-sla-layout">
        <div className="dashboard-donut-wrap">
          {eligible > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={data}
                  dataKey="value"
                  nameKey="name"
                  startAngle={90}
                  endAngle={-270}
                  innerRadius="68%"
                  outerRadius="91%"
                  paddingAngle={3}
                  stroke="none"
                  isAnimationActive={false}
                >
                  {data.map((item) => (
                    <Cell key={item.name} fill={item.color} />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(value, name) => [
                    `${numberFormat.format(value)} yêu cầu`,
                    name,
                  ]}
                  contentStyle={TOOLTIP_STYLE}
                  itemStyle={TOOLTIP_ITEM_STYLE}
                />
              </PieChart>
            </ResponsiveContainer>
          ) : (
            <div className="dashboard-chart-empty">
              Chưa có ticket đủ điều kiện tính SLA
            </div>
          )}
          {eligible > 0 && (
            <div className="dashboard-donut-center" aria-live="polite">
              <strong>
                {rate == null ? "—" : `${Number(rate).toFixed(1)}%`}
              </strong>
              <span>đúng hạn</span>
            </div>
          )}
        </div>
        <div className="dashboard-chart-legend">
          <div>
            <span>
              <i className="sla-met-dot" />
              Đúng hạn
            </span>
            <strong>{numberFormat.format(met)}</strong>
          </div>
          <div>
            <span>
              <i className="sla-missed-dot" />
              Quá hạn
            </span>
            <strong>{numberFormat.format(missed)}</strong>
          </div>
          <small>{numberFormat.format(eligible)} ticket được tính SLA</small>
          <small>{periodLabel(period)}</small>
        </div>
      </div>
    </ChartPanel>
  );
}

function ChannelChart({ channels, period }) {
  const data = channels.map((item) => {
    const channel = String(item.channel || "").toLowerCase();
    const label =
      channel === "web" || channel === "webform"
        ? "Web Form"
        : channel
          ? channel.charAt(0).toUpperCase() + channel.slice(1)
          : "Khác";
    return {
      name: label,
      count: Number(item.count) || 0,
      color: CHANNEL_COLORS[channel] || "#8b9b91",
    };
  });
  const total = data.reduce((sum, item) => sum + item.count, 0);

  return (
    <ChartPanel
      title="Ticket theo kênh"
      description="Phân bổ ticket tiếp nhận"
      controls={
        <span className="chart-period-label">{periodLabel(period)}</span>
      }
    >
      {total > 0 ? (
        <div className="dashboard-channel-layout">
          <div className="dashboard-donut-wrap">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={data}
                  dataKey="count"
                  nameKey="name"
                  startAngle={90}
                  endAngle={-270}
                  innerRadius="68%"
                  outerRadius="91%"
                  paddingAngle={3}
                  stroke="none"
                  isAnimationActive={false}
                >
                  {data.map((item) => (
                    <Cell key={item.name} fill={item.color} />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(value) => [
                    `${numberFormat.format(value)} yêu cầu`,
                    "Số lượng",
                  ]}
                  contentStyle={TOOLTIP_STYLE}
                  itemStyle={TOOLTIP_ITEM_STYLE}
                />
              </PieChart>
            </ResponsiveContainer>
            <div className="dashboard-donut-center">
              <strong>{numberFormat.format(total)}</strong>
              <span>ticket</span>
            </div>
          </div>
          <div className="dashboard-chart-legend">
            {data.map((item) => (
              <div key={item.name}>
                <span>
                  <i style={{ backgroundColor: item.color }} />
                  {item.name}
                </span>
                <strong>{numberFormat.format(item.count)}</strong>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="dashboard-chart-empty">Chưa có ticket trong kỳ này</div>
      )}
    </ChartPanel>
  );
}

function SentimentChart({ sentiments, period }) {
  const data = sentiments.map((item) => {
    const key = String(item.label || "unclassified").toLowerCase();
    const sentiment = SENTIMENTS[key] || {
      label: key,
      color: "#8b9b91",
    };
    return {
      label: sentiment.label,
      count: Number(item.count) || 0,
      color: sentiment.color,
    };
  });

  return (
    <ChartPanel
      title="Cảm xúc khách hàng"
      description="Phân loại cảm xúc từ AI"
      controls={
        <span className="chart-period-label">{periodLabel(period)}</span>
      }
    >
      {data.length > 0 ? (
        <div className="dashboard-sentiment-chart">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data}
              layout="vertical"
              margin={{ top: 4, right: 12, left: 0, bottom: 0 }}
              barCategoryGap={12}
            >
              <CartesianGrid
                horizontal={false}
                stroke="var(--hd-border-subtle)"
                strokeDasharray="3 4"
              />
              <XAxis
                type="number"
                allowDecimals={false}
                axisLine={false}
                tickLine={false}
                tick={{ fill: "var(--hd-text-muted)", fontSize: 11 }}
              />
              <YAxis
                type="category"
                dataKey="label"
                width={96}
                axisLine={false}
                tickLine={false}
                tick={{ fill: "var(--hd-text-secondary)", fontSize: 11.5 }}
              />
              <Tooltip
                formatter={(value) => [
                  `${numberFormat.format(value)} yêu cầu`,
                  "Số lượng",
                ]}
                contentStyle={TOOLTIP_STYLE}
                itemStyle={TOOLTIP_ITEM_STYLE}
              />
              <Bar
                dataKey="count"
                radius={[0, 5, 5, 0]}
                maxBarSize={24}
                isAnimationActive={false}
              >
                {data.map((item) => (
                  <Cell key={item.label} fill={item.color} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="dashboard-chart-empty">Chưa có dữ liệu cảm xúc</div>
      )}
    </ChartPanel>
  );
}

export default function DashboardCharts() {
  const [period, setPeriod] = useState("30");
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const range = getDateRange(period);

    setLoading(true);
    setError("");

    api
      .get("/dashboard/summary", {
        params: range,
        signal: controller.signal,
      })
      .then((response) => {
        const result = response?.data?.by_channel ? response.data : response;
        if (
          !result ||
          !Array.isArray(result.by_channel) ||
          !Array.isArray(result.by_sentiment) ||
          !result.sla
        ) {
          throw new Error("INVALID_DASHBOARD_RESPONSE");
        }
        setSummary(result);
      })
      .catch((requestError) => {
        if (controller.signal.aborted) return;
        setError(
          requestError.message === "INVALID_DASHBOARD_RESPONSE"
            ? "Máy chủ trả về dữ liệu thống kê không hợp lệ."
            : getApiErrorMessage(requestError),
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [period, retryCount]);

  const statePanel = (
    <DashboardChartState
      loading={loading}
      error={error}
      onRetry={() => setRetryCount((count) => count + 1)}
    />
  );

  if (loading || error || !summary) return statePanel;

  return (
    <>
      <SlaChart sla={summary.sla} period={period} onPeriodChange={setPeriod} />
      <ChannelChart channels={summary.by_channel} period={period} />
      <SentimentChart sentiments={summary.by_sentiment} period={period} />
    </>
  );
}
