from .maps import (
    asset_data_uri,
    render_europe_map_svg,
    render_run_route_map_svg,
    render_stadium_map_svg,
    render_warsaw_map_svg,
)

WIDE_MODES = {"duo_inner", "ipad"}


def SCREENS_CSS() -> str:
    return """
.pp-screen {
  width: 100%;
  height: 100%;
  position: relative;
  overflow: hidden;
  container-type: size;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  background: #F2F2F7;
  color: #111317;
  font-family: 'SFPro', -apple-system, BlinkMacSystemFont, sans-serif;
  -webkit-font-smoothing: antialiased;
  line-height: 1.2;
}
.pp-screen *, .pp-screen *::before, .pp-screen *::after {
  box-sizing: border-box;
}
.pp-mode-iphone, .pp-mode-header-clean { --u: 0.254cqw; }
.pp-mode-duo-outer { --u: 0.222cqw; }
.pp-mode-duo-inner { --u: 0.136cqw; }
.pp-mode-ipad { --u: 0.132cqw; }

.pp-map-fill {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.pp-map-svg {
  width: 100%;
  height: 100%;
  display: block;
}

.pp-floating-top {
  position: relative;
  z-index: 4;
  display: flex;
  align-items: center;
  gap: calc(8 * var(--u));
  padding: calc(10 * var(--u)) calc(12 * var(--u)) calc(8 * var(--u));
  overflow: hidden;
}
.pp-frost-pill {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: calc(5 * var(--u));
  padding: calc(8 * var(--u)) calc(13 * var(--u));
  border-radius: 999px;
  background: rgba(248, 250, 252, 0.86);
  backdrop-filter: blur(18px);
  border: calc(1.2 * var(--u)) solid rgba(255, 255, 255, 0.8);
  box-shadow: 0 calc(3 * var(--u)) calc(10 * var(--u)) rgba(15, 23, 42, 0.12);
  font-size: calc(13.5 * var(--u));
  font-weight: 600;
  color: #1A1D22;
  white-space: nowrap;
  flex-shrink: 0;
}
.pp-frost-pill.active {
  background: rgba(0, 122, 255, 0.18);
  border: calc(1.6 * var(--u)) solid #007AFF;
  color: #0066D6;
}
.pp-count-badge {
  position: absolute;
  top: calc(-6 * var(--u));
  right: calc(-4 * var(--u));
  background: #007AFF;
  color: #FFFFFF;
  font-size: calc(10 * var(--u));
  font-weight: 700;
  padding: calc(1.5 * var(--u)) calc(5.5 * var(--u));
  border-radius: 999px;
  border: calc(1.5 * var(--u)) solid #FFFFFF;
  line-height: 1.1;
}

.pp-bottom-chrome {
  position: absolute;
  left: 0;
  right: 0;
  bottom: calc(22 * var(--u));
  z-index: 8;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: calc(9 * var(--u));
  pointer-events: none;
}
.pp-mode-duo-outer .pp-bottom-chrome {
  bottom: calc(16 * var(--u));
  gap: calc(7 * var(--u));
}
.pp-cat-pill {
  display: inline-flex;
  align-items: center;
  padding: calc(4 * var(--u));
  border-radius: 999px;
  background: rgba(246, 247, 249, 0.88);
  backdrop-filter: blur(20px);
  border: calc(1 * var(--u)) solid rgba(255, 255, 255, 0.72);
  box-shadow: 0 calc(4 * var(--u)) calc(14 * var(--u)) rgba(0, 0, 0, 0.14);
}
.pp-cat-seg {
  padding: calc(6 * var(--u)) calc(18 * var(--u));
  border-radius: 999px;
  font-size: calc(13.5 * var(--u));
  font-weight: 600;
  color: #4A4F59;
}
.pp-cat-seg.active {
  background: #E5E5EA;
  color: #111317;
  box-shadow: 0 calc(1.5 * var(--u)) calc(4 * var(--u)) rgba(0, 0, 0, 0.1);
}
.pp-tab-bar {
  display: inline-flex;
  align-items: center;
  gap: calc(6 * var(--u));
  padding: calc(7 * var(--u)) calc(14 * var(--u));
  border-radius: 999px;
  background: rgba(248, 249, 252, 0.92);
  backdrop-filter: blur(22px);
  border: calc(1 * var(--u)) solid rgba(255, 255, 255, 0.78);
  box-shadow: 0 calc(6 * var(--u)) calc(20 * var(--u)) rgba(0, 0, 0, 0.16);
}
.pp-tab-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: calc(2 * var(--u));
  min-width: calc(54 * var(--u));
  color: #7A808B;
}
.pp-tab-item.active {
  color: #007AFF;
}
.pp-tab-icon {
  width: calc(20 * var(--u));
  height: calc(20 * var(--u));
}
.pp-tab-label {
  font-size: calc(9.5 * var(--u));
  font-weight: 600;
}

.pp-story-dock {
  position: absolute;
  right: calc(22 * var(--u));
  top: calc(74 * var(--u));
  width: calc(268 * var(--u));
  z-index: 6;
  border-radius: calc(16 * var(--u));
  background: rgba(250, 251, 253, 0.94);
  backdrop-filter: blur(22px);
  border: calc(1 * var(--u)) solid rgba(255, 255, 255, 0.85);
  box-shadow: 0 calc(14 * var(--u)) calc(34 * var(--u)) rgba(12, 20, 34, 0.22);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.pp-story-photo {
  width: 100%;
  height: calc(158 * var(--u));
  object-fit: cover;
  display: block;
}
.pp-story-body {
  padding: calc(14 * var(--u));
  display: flex;
  flex-direction: column;
  gap: calc(9 * var(--u));
}
.pp-story-title {
  font-size: calc(17 * var(--u));
  font-weight: 700;
  color: #111317;
  line-height: 1.22;
}
.pp-story-meta {
  font-size: calc(12.5 * var(--u));
  color: #5C626E;
  display: flex;
  align-items: center;
  gap: calc(5 * var(--u));
}
.pp-story-time-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: calc(2 * var(--u));
}

.pp-flip-clock {
  display: inline-flex;
  align-items: center;
  gap: calc(2.5 * var(--u));
  font-family: 'SFProRounded', 'SFPro', sans-serif;
}
.pp-flip-digit {
  position: relative;
  width: calc(18 * var(--u));
  height: calc(25 * var(--u));
  border-radius: calc(4.5 * var(--u));
  background: linear-gradient(180deg, #353940 0%, #282B31 48%, #181A1F 52%, #1D2026 100%);
  border: calc(0.8 * var(--u)) solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 calc(2 * var(--u)) calc(5 * var(--u)) rgba(0, 0, 0, 0.42);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: calc(15.5 * var(--u));
  font-weight: 800;
  color: #FFFFFF;
}
.pp-flip-digit::after {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  top: 50%;
  height: calc(1 * var(--u));
  background: rgba(0, 0, 0, 0.6);
}
.pp-flip-colon {
  font-size: calc(15 * var(--u));
  font-weight: 800;
  color: #FFFFFF;
  text-shadow: 0 calc(1 * var(--u)) calc(3 * var(--u)) rgba(0, 0, 0, 0.6);
  margin: 0 calc(0.5 * var(--u));
}
.pp-flip-clock.dark-colon .pp-flip-colon {
  color: #262930;
  text-shadow: none;
}

.pp-signal {
  display: inline-flex;
  align-items: center;
  gap: calc(3.5 * var(--u));
  padding: calc(3 * var(--u)) calc(7.5 * var(--u));
  border-radius: calc(6 * var(--u));
  font-size: calc(10 * var(--u));
  font-weight: 800;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  white-space: nowrap;
}
.pp-signal-gold-dark {
  color: #FFC24D;
  background: rgba(255, 168, 36, 0.18);
  border: calc(1 * var(--u)) solid rgba(255, 189, 71, 0.42);
}
.pp-signal-gold-light {
  color: #944705;
  background: rgba(245, 148, 20, 0.15);
  border: calc(1 * var(--u)) solid rgba(245, 148, 20, 0.28);
}
.pp-signal-sky-light {
  color: #0A5CA3;
  background: rgba(10, 92, 163, 0.12);
  border: calc(1 * var(--u)) solid rgba(10, 92, 163, 0.22);
}
.pp-tag-dark {
  color: rgba(255, 255, 255, 0.82);
  background: rgba(255, 255, 255, 0.12);
  padding: calc(3 * var(--u)) calc(7 * var(--u));
  border-radius: calc(6 * var(--u));
  font-size: calc(10 * var(--u));
  font-weight: 700;
  letter-spacing: 0.03em;
}
.pp-tag-light {
  color: #4D535E;
  background: #ECEEF2;
  padding: calc(3 * var(--u)) calc(7 * var(--u));
  border-radius: calc(6 * var(--u));
  font-size: calc(10 * var(--u));
  font-weight: 700;
  letter-spacing: 0.03em;
}

.pp-filter-bar {
  background: #F2F2F7;
  padding: calc(8 * var(--u)) calc(12 * var(--u)) calc(9 * var(--u));
  border-bottom: calc(1 * var(--u)) solid rgba(0, 0, 0, 0.08);
  display: flex;
  flex-direction: column;
  gap: calc(7 * var(--u));
  flex-shrink: 0;
}
.pp-mode-duo-outer .pp-filter-bar {
  padding: calc(6 * var(--u)) calc(11 * var(--u)) calc(7 * var(--u));
  gap: calc(6 * var(--u));
}
.pp-filter-row {
  display: flex;
  align-items: center;
  gap: calc(7 * var(--u));
  overflow: hidden;
}
.pp-circle-btn {
  width: calc(36 * var(--u));
  height: calc(36 * var(--u));
  border-radius: 50%;
  background: #FFFFFF;
  border: calc(1 * var(--u)) solid rgba(0, 0, 0, 0.06);
  box-shadow: 0 calc(1.5 * var(--u)) calc(4 * var(--u)) rgba(0, 0, 0, 0.06);
  display: flex;
  align-items: center;
  justify-content: center;
  color: #1C1F24;
  flex-shrink: 0;
}
.pp-white-pill {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: calc(5 * var(--u));
  padding: calc(7.5 * var(--u)) calc(12 * var(--u));
  border-radius: 999px;
  background: #FFFFFF;
  border: calc(1 * var(--u)) solid rgba(0, 0, 0, 0.07);
  box-shadow: 0 calc(1 * var(--u)) calc(3 * var(--u)) rgba(0, 0, 0, 0.05);
  font-size: calc(13 * var(--u));
  font-weight: 600;
  color: #1A1D22;
  white-space: nowrap;
  flex-shrink: 0;
}
.pp-white-pill.active-blue {
  background: rgba(0, 122, 255, 0.12);
  border: calc(1.4 * var(--u)) solid #007AFF;
  color: #0066D6;
}
.pp-white-pill.active-green {
  background: #DCF5E4;
  border: calc(1.4 * var(--u)) solid #14803D;
  color: #0D5C3B;
}
.pp-white-pill.compact {
  padding: calc(6 * var(--u)) calc(11 * var(--u));
  font-size: calc(12 * var(--u));
}
.pp-inline-badge {
  background: #007AFF;
  color: #FFFFFF;
  font-size: calc(10 * var(--u));
  font-weight: 700;
  padding: calc(1 * var(--u)) calc(5.5 * var(--u));
  border-radius: 999px;
}

.pp-feed {
  flex: 1;
  min-height: 0;
  padding: calc(10 * var(--u)) calc(12 * var(--u)) calc(96 * var(--u));
  display: flex;
  flex-direction: column;
  gap: calc(10 * var(--u));
  overflow: hidden;
}
.pp-mode-duo-outer .pp-feed {
  padding: calc(8 * var(--u)) calc(11 * var(--u)) calc(84 * var(--u));
  gap: calc(7 * var(--u));
}
.pp-hero-banner {
  position: relative;
  height: calc(154 * var(--u));
  border-radius: calc(14 * var(--u));
  overflow: hidden;
  flex-shrink: 0;
  box-shadow: 0 calc(6 * var(--u)) calc(18 * var(--u)) rgba(15, 23, 42, 0.16);
}
.pp-hero-banner.wide {
  height: calc(172 * var(--u));
}
.pp-mode-duo-outer .pp-hero-banner {
  height: calc(100 * var(--u));
}
.pp-hero-banner img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.pp-hero-scrim {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(14, 18, 26, 0.08) 12%, rgba(14, 18, 26, 0.86) 100%);
  padding: calc(12 * var(--u)) calc(14 * var(--u));
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  gap: calc(4 * var(--u));
}
.pp-hero-row {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: calc(10 * var(--u));
}
.pp-hero-title {
  font-size: calc(17.5 * var(--u));
  font-weight: 800;
  color: #FFFFFF;
  line-height: 1.15;
}
.pp-hero-sub {
  font-size: calc(12 * var(--u));
  font-weight: 500;
  color: rgba(255, 255, 255, 0.84);
}
.pp-gold-chev {
  width: calc(30 * var(--u));
  height: calc(30 * var(--u));
  border-radius: 50%;
  background: rgba(255, 194, 77, 0.24);
  border: calc(1.2 * var(--u)) solid rgba(255, 194, 77, 0.6);
  color: #FFC24D;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: calc(16 * var(--u));
  font-weight: 700;
  flex-shrink: 0;
}

.pp-day-header {
  font-size: calc(15.5 * var(--u));
  font-weight: 800;
  color: #111317;
  padding: calc(2 * var(--u)) calc(2 * var(--u)) 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.pp-day-horizon {
  font-size: calc(11 * var(--u));
  font-weight: 700;
  color: #007AFF;
  background: rgba(0, 122, 255, 0.1);
  padding: calc(2.5 * var(--u)) calc(8 * var(--u));
  border-radius: 999px;
}

.pp-event-card {
  display: flex;
  gap: calc(11 * var(--u));
  padding: calc(10 * var(--u));
  border-radius: calc(12 * var(--u));
  background: #FFFFFF;
  box-shadow: 0 calc(2 * var(--u)) calc(8 * var(--u)) rgba(15, 23, 42, 0.06);
  flex-shrink: 0;
}
.pp-mode-duo-outer .pp-event-card {
  padding: calc(8 * var(--u));
  gap: calc(9 * var(--u));
}
.pp-event-card.highlight {
  background: linear-gradient(135deg, #1C1F24 0%, #262930 100%);
  border: calc(1.2 * var(--u)) solid rgba(255, 189, 71, 0.45);
  box-shadow: 0 calc(8 * var(--u)) calc(20 * var(--u)) rgba(15, 20, 30, 0.24);
}
.pp-event-poster {
  position: relative;
  width: calc(96 * var(--u));
  height: calc(124 * var(--u));
  border-radius: calc(10 * var(--u));
  overflow: hidden;
  flex-shrink: 0;
}
.pp-mode-duo-outer .pp-event-poster {
  width: calc(76 * var(--u));
  height: calc(92 * var(--u));
}
.pp-event-poster img,
.pp-event-poster svg.pp-poster-svg {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.pp-poster-scrim {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(0,0,0,0) 45%, rgba(0,0,0,0.82) 100%);
  display: flex;
  align-items: flex-end;
  justify-content: center;
  padding-bottom: calc(7 * var(--u));
}
.pp-event-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: calc(5 * var(--u));
}
.pp-event-title {
  font-size: calc(15 * var(--u));
  font-weight: 700;
  color: #111317;
  line-height: 1.24;
}
.pp-event-card.highlight .pp-event-title {
  color: rgba(255, 255, 255, 0.96);
}
.pp-event-venue {
  font-size: calc(12 * var(--u));
  color: #646B76;
  display: flex;
  align-items: center;
  gap: calc(4 * var(--u));
}
.pp-event-card.highlight .pp-event-venue {
  color: rgba(255, 255, 255, 0.72);
}
.pp-badge-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: calc(5 * var(--u));
}
.pp-ticket-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: calc(2 * var(--u));
}
.pp-ticket-pill {
  display: inline-flex;
  align-items: center;
  gap: calc(4 * var(--u));
  padding: calc(5 * var(--u)) calc(10 * var(--u));
  border-radius: calc(8 * var(--u));
  background: #007AFF;
  color: #FFFFFF;
  font-size: calc(11.5 * var(--u));
  font-weight: 700;
}
.pp-ticket-pill.subtle {
  background: rgba(0, 122, 255, 0.12);
  color: #0066D6;
}

.pp-two-col {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: calc(12 * var(--u));
  flex: 1;
  min-height: 0;
  align-content: start;
}
.pp-col-stack {
  display: flex;
  flex-direction: column;
  gap: calc(10 * var(--u));
  min-width: 0;
}

.pp-blue-cta {
  width: 100%;
  padding: calc(12 * var(--u)) calc(16 * var(--u));
  border-radius: calc(12 * var(--u));
  background: #007AFF;
  color: #FFFFFF;
  font-size: calc(15 * var(--u));
  font-weight: 700;
  text-align: center;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: calc(6 * var(--u));
  box-shadow: 0 calc(4 * var(--u)) calc(12 * var(--u)) rgba(0, 122, 255, 0.28);
  flex-shrink: 0;
}
.pp-airline-cta {
  width: 100%;
  padding: calc(13 * var(--u)) calc(18 * var(--u));
  border-radius: calc(12 * var(--u));
  color: #FFFFFF;
  font-size: calc(15.5 * var(--u));
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: space-between;
  box-shadow: 0 calc(5 * var(--u)) calc(14 * var(--u)) rgba(0, 0, 0, 0.2);
  flex-shrink: 0;
}

.pp-citybreak-top {
  position: relative;
  height: 29%;
  width: 100%;
  flex-shrink: 0;
  overflow: hidden;
}
.pp-citybreak-sheet {
  position: relative;
  margin-top: calc(-14 * var(--u));
  flex: 1;
  min-height: 0;
  background: #FFFFFF;
  border-radius: calc(20 * var(--u)) calc(20 * var(--u)) 0 0;
  box-shadow: 0 calc(-6 * var(--u)) calc(22 * var(--u)) rgba(10, 20, 38, 0.16);
  padding: calc(8 * var(--u)) calc(14 * var(--u)) calc(22 * var(--u));
  display: flex;
  flex-direction: column;
  gap: calc(8 * var(--u));
}
.pp-mode-duo-outer .pp-citybreak-sheet {
  gap: calc(5 * var(--u));
  padding: calc(6 * var(--u)) calc(12 * var(--u)) calc(18 * var(--u));
}
.pp-grabber {
  width: calc(38 * var(--u));
  height: calc(4.5 * var(--u));
  border-radius: 999px;
  background: #D1D5DB;
  margin: 0 auto calc(2 * var(--u));
  flex-shrink: 0;
}
.pp-cal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: calc(10 * var(--u));
  flex-shrink: 0;
}
.pp-cal-city {
  display: flex;
  align-items: center;
  gap: calc(10 * var(--u));
}
.pp-cal-thumb {
  width: calc(38 * var(--u));
  height: calc(38 * var(--u));
  border-radius: calc(10 * var(--u));
  object-fit: cover;
  border: calc(1.5 * var(--u)) solid rgba(0, 0, 0, 0.08);
}
.pp-cal-title {
  font-size: calc(16 * var(--u));
  font-weight: 800;
  color: #111317;
}
.pp-cal-sub {
  font-size: calc(11.5 * var(--u));
  color: #646B76;
  margin-top: calc(1.5 * var(--u));
}
.pp-cal-month-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: calc(1 * var(--u)) 0;
  flex-shrink: 0;
}
.pp-cal-month {
  font-size: calc(14.5 * var(--u));
  font-weight: 700;
  color: #111317;
}
.pp-legend {
  display: flex;
  align-items: center;
  gap: calc(9 * var(--u));
  font-size: calc(10.5 * var(--u));
  font-weight: 600;
  color: #5D6470;
}
.pp-dot {
  width: calc(7 * var(--u));
  height: calc(7 * var(--u));
  border-radius: 50%;
  display: inline-block;
  margin-right: calc(3 * var(--u));
}
.pp-cal-weekdays {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  text-align: center;
  font-size: calc(10.5 * var(--u));
  font-weight: 600;
  color: #8A909B;
  flex-shrink: 0;
}
.pp-cal-grid {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: calc(4.5 * var(--u));
  flex: 1;
  align-content: start;
}
.pp-cal-cell {
  border-radius: calc(8.5 * var(--u));
  padding: calc(4.5 * var(--u)) calc(2 * var(--u));
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: calc(1 * var(--u));
  background: #F5F6F8;
  min-height: calc(45 * var(--u));
}
.pp-mode-duo-outer .pp-cal-cell {
  min-height: calc(31 * var(--u));
  padding: calc(2.5 * var(--u)) calc(1.5 * var(--u));
  gap: calc(0.5 * var(--u));
}
.pp-mode-duo-outer .pp-cal-hr {
  display: none;
}
.pp-cal-cell.empty {
  background: transparent;
}
.pp-cal-cell.low {
  background: #EAF8EE;
}
.pp-cal-cell.low.best {
  background: #DCF5E4;
  border: calc(1.6 * var(--u)) solid #14803D;
}
.pp-cal-cell.mid {
  background: #FEF5EB;
}
.pp-cal-cell.high {
  background: #FDEEEE;
}
.pp-cal-day {
  font-size: calc(12 * var(--u));
  font-weight: 700;
  color: #1C1F24;
}
.pp-cal-hr {
  font-size: calc(8.5 * var(--u));
  color: #7D8490;
}
.pp-cal-price {
  font-size: calc(10.2 * var(--u));
  font-weight: 800;
  white-space: nowrap;
}
.pp-cal-cell.low .pp-cal-price { color: #14803D; }
.pp-cal-cell.mid .pp-cal-price { color: #B5540A; }
.pp-cal-cell.high .pp-cal-price { color: #BA1C1C; }

.pp-summary-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: calc(9 * var(--u)) calc(12 * var(--u));
  border-radius: calc(10 * var(--u));
  background: #F4F7FB;
  border: calc(1 * var(--u)) solid #DCE8F7;
  font-size: calc(12 * var(--u));
  font-weight: 600;
  color: #1E293B;
  flex-shrink: 0;
}
.pp-summary-price {
  color: #14803D;
  font-weight: 800;
  font-size: calc(13.5 * var(--u));
  white-space: nowrap;
}

.pp-split-pane {
  display: grid;
  grid-template-columns: 46% 54%;
  height: 100%;
  width: 100%;
  background: #FFFFFF;
}
.pp-split-pane.even {
  grid-template-columns: 48% 52%;
}
.pp-pane-left {
  position: relative;
  height: 100%;
  overflow: hidden;
  border-right: calc(1 * var(--u)) solid rgba(0, 0, 0, 0.08);
  display: flex;
  flex-direction: column;
}
.pp-pane-right {
  height: 100%;
  padding: calc(16 * var(--u)) calc(16 * var(--u)) calc(26 * var(--u));
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  gap: calc(12 * var(--u));
  background: #FFFFFF;
  overflow: hidden;
}
.pp-pane-right .pp-blue-cta,
.pp-pane-right .pp-airline-cta {
  margin-top: auto;
}
.pp-hotel-mini {
  display: flex;
  align-items: center;
  gap: calc(10 * var(--u));
  padding: calc(10 * var(--u));
  border-radius: calc(12 * var(--u));
  background: #F5F7FA;
  border: calc(1 * var(--u)) solid #E5E9F0;
  flex-shrink: 0;
}
.pp-hotel-mini img {
  width: calc(56 * var(--u));
  height: calc(56 * var(--u));
  border-radius: calc(8 * var(--u));
  object-fit: cover;
}

.pp-trip-sheet {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: #FFFFFF;
}
.pp-match-header {
  background: linear-gradient(180deg, #EAF4FF 0%, #F5F9FF 100%);
  padding: calc(8 * var(--u)) calc(14 * var(--u)) calc(12 * var(--u));
  border-bottom: calc(1 * var(--u)) solid rgba(0, 0, 0, 0.06);
  flex-shrink: 0;
}
.pp-league-label {
  text-align: center;
  font-size: calc(13 * var(--u));
  font-weight: 700;
  color: #1C1F24;
  margin-bottom: calc(8 * var(--u));
}
.pp-match-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: calc(8 * var(--u));
}
.pp-team-box {
  display: flex;
  align-items: center;
  gap: calc(8 * var(--u));
  flex: 1;
}
.pp-team-box.away {
  justify-content: flex-end;
  text-align: right;
}
.pp-crest {
  width: calc(40 * var(--u));
  height: calc(40 * var(--u));
  object-fit: contain;
  flex-shrink: 0;
}
.pp-team-code {
  font-size: calc(15 * var(--u));
  font-weight: 800;
  color: #111317;
}
.pp-team-name {
  font-size: calc(11 * var(--u));
  color: #6A717D;
}
.pp-kickoff {
  text-align: center;
  padding: 0 calc(4 * var(--u));
}
.pp-kickoff-date {
  font-size: calc(14 * var(--u));
  font-weight: 800;
  color: #111317;
}
.pp-kickoff-time {
  font-size: calc(13 * var(--u));
  font-weight: 600;
  color: #5D6470;
}

.pp-run-header {
  background: linear-gradient(180deg, #FCE0C3 0%, #F7CEAA 100%);
  padding: calc(8 * var(--u)) calc(14 * var(--u)) calc(13 * var(--u));
  border-bottom: calc(1 * var(--u)) solid rgba(181, 84, 10, 0.14);
  flex-shrink: 0;
}
.pp-run-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: calc(10 * var(--u));
}
.pp-run-title-wrap {
  display: flex;
  align-items: center;
  gap: calc(10 * var(--u));
}
.pp-run-icon {
  width: calc(36 * var(--u));
  height: calc(36 * var(--u));
  border-radius: 50%;
  background: rgba(181, 84, 10, 0.16);
  display: flex;
  align-items: center;
  justify-content: center;
  color: #C8520A;
  flex-shrink: 0;
}
.pp-run-name {
  font-size: calc(15.5 * var(--u));
  font-weight: 800;
  color: #1F1712;
}
.pp-run-dist {
  font-size: calc(13 * var(--u));
  font-weight: 700;
  color: #B5540A;
  margin-top: calc(1.5 * var(--u));
}
.pp-run-date {
  font-size: calc(14 * var(--u));
  font-weight: 700;
  color: #6B4F3B;
}

.pp-trip-body {
  flex: 1;
  min-height: 0;
  padding: calc(10 * var(--u)) calc(14 * var(--u)) calc(24 * var(--u));
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: calc(8 * var(--u));
}
.pp-pane-left .pp-trip-body {
  justify-content: flex-start;
  gap: calc(14 * var(--u));
  padding: calc(14 * var(--u)) calc(16 * var(--u)) calc(26 * var(--u));
}
.pp-pane-left .pp-trip-body .pp-blue-cta {
  margin-top: auto;
}
.pp-venue-line {
  font-size: calc(13 * var(--u));
  color: #5C626E;
}
.pp-venue-line strong {
  color: #111317;
  font-weight: 700;
}
.pp-map-card {
  position: relative;
  width: 100%;
  height: calc(132 * var(--u));
  border-radius: calc(14 * var(--u));
  overflow: hidden;
  border: calc(1 * var(--u)) solid rgba(0, 0, 0, 0.08);
  flex-shrink: 0;
}
.pp-route-overlay {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: calc(20 * var(--u)) calc(12 * var(--u)) calc(9 * var(--u));
  background: linear-gradient(180deg, rgba(12, 18, 28, 0) 0%, rgba(12, 18, 28, 0.78) 100%);
  color: #FFFFFF;
  font-size: calc(12.5 * var(--u));
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.pp-map-watermark {
  position: absolute;
  left: calc(10 * var(--u));
  bottom: calc(8 * var(--u));
  font-size: calc(11.5 * var(--u));
  font-weight: 700;
  color: rgba(42, 49, 44, 0.84);
  text-shadow: 0 0 calc(4 * var(--u)) rgba(255, 255, 255, 0.9);
  pointer-events: none;
}
.pp-map-card.tall {
  height: calc(154 * var(--u));
}
.pp-map-card.wide-tall {
  flex: 1 1 auto;
  height: auto;
  min-height: calc(290 * var(--u));
  max-height: calc(430 * var(--u));
}
.pp-mode-duo-outer .pp-map-card {
  height: calc(104 * var(--u));
}
.pp-mode-duo-outer .pp-map-card.tall {
  height: calc(114 * var(--u));
}
.pp-section-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: calc(11.5 * var(--u));
  font-weight: 700;
  letter-spacing: 0.04em;
  color: #7A808B;
  text-transform: uppercase;
  flex-shrink: 0;
}
.pp-section-right {
  font-size: calc(13 * var(--u));
  font-weight: 700;
  color: #111317;
  text-transform: none;
  letter-spacing: 0;
}
.pp-dist-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: calc(12 * var(--u));
  color: #646B76;
  flex-shrink: 0;
}
.pp-link-blue {
  color: #007AFF;
  font-weight: 600;
}
.pp-dots {
  display: flex;
  justify-content: center;
  gap: calc(5 * var(--u));
  flex-shrink: 0;
}
.pp-dots span {
  width: calc(6 * var(--u));
  height: calc(6 * var(--u));
  border-radius: 50%;
  background: #D1D5DB;
}
.pp-dots span.active {
  background: #007AFF;
}

.pp-flight-strip {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: calc(6 * var(--u));
  flex-shrink: 0;
}
.pp-strip-day {
  border-radius: calc(10 * var(--u));
  padding: calc(7 * var(--u)) calc(4 * var(--u));
  text-align: center;
  background: #F6F7F9;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: calc(2 * var(--u));
  position: relative;
}
.pp-strip-day.selected {
  background: #EAF4FF;
  border: calc(1.8 * var(--u)) solid #007AFF;
}
.pp-strip-day.event-day {
  background: #FCEBF9;
  border: calc(1.8 * var(--u)) solid #D62EB8;
}
.pp-strip-star {
  color: #F59E0B;
  font-size: calc(9 * var(--u));
  line-height: 1;
}
.pp-strip-date {
  font-size: calc(11.5 * var(--u));
  font-weight: 800;
  color: #111317;
}
.pp-strip-wd {
  font-size: calc(9.5 * var(--u));
  color: #7A808B;
}
.pp-strip-hr {
  font-size: calc(10 * var(--u));
  font-weight: 600;
  color: #4A4F59;
}
.pp-strip-price {
  font-size: calc(11.5 * var(--u));
  font-weight: 800;
  color: #111317;
  white-space: nowrap;
}
.pp-strip-event-tag {
  font-size: calc(10.5 * var(--u));
  font-weight: 800;
  color: #B81D9C;
  letter-spacing: 0.02em;
}
.pp-strip-event-sub {
  font-size: calc(10 * var(--u));
  font-weight: 700;
  color: #C425A6;
}

.pp-info-tiles {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: calc(8 * var(--u));
  flex-shrink: 0;
}
.pp-info-tile {
  padding: calc(10 * var(--u)) calc(12 * var(--u));
  border-radius: calc(10 * var(--u));
  background: #F5F6F9;
  border: calc(1 * var(--u)) solid #E8EBF0;
}
.pp-info-tile-k {
  font-size: calc(11 * var(--u));
  color: #6B7280;
}
.pp-info-tile-v {
  font-size: calc(14 * var(--u));
  font-weight: 800;
  color: #111317;
  margin-top: calc(2 * var(--u));
}

.pp-section-title {
  font-size: calc(15 * var(--u));
  font-weight: 800;
  color: #111317;
  padding: calc(1 * var(--u)) calc(2 * var(--u));
  flex-shrink: 0;
}
.pp-countries-row {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: calc(8 * var(--u));
  flex-shrink: 0;
}
.pp-countries-row.four {
  grid-template-columns: repeat(4, 1fr);
}
.pp-country-tile {
  position: relative;
  height: calc(96 * var(--u));
  border-radius: calc(12 * var(--u));
  overflow: hidden;
  box-shadow: 0 calc(3 * var(--u)) calc(10 * var(--u)) rgba(15, 23, 42, 0.14);
}
.pp-country-tile.tall {
  height: calc(114 * var(--u));
}
.pp-mode-duo-outer .pp-country-tile {
  height: calc(80 * var(--u));
}
.pp-country-tile img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.pp-country-scrim {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(0,0,0,0.04) 30%, rgba(0,0,0,0.78) 100%);
  padding: calc(8 * var(--u));
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
}
.pp-country-flag {
  position: absolute;
  top: calc(7 * var(--u));
  right: calc(7 * var(--u));
  width: calc(22 * var(--u));
  height: calc(22 * var(--u));
  border-radius: 50%;
  overflow: hidden;
  border: calc(1.5 * var(--u)) solid rgba(255, 255, 255, 0.9);
  box-shadow: 0 calc(2 * var(--u)) calc(5 * var(--u)) rgba(0, 0, 0, 0.25);
}
.pp-country-name {
  font-size: calc(13.5 * var(--u));
  font-weight: 800;
  color: #FFFFFF;
}
.pp-country-price {
  font-size: calc(11 * var(--u));
  font-weight: 600;
  color: rgba(255, 255, 255, 0.88);
  margin-top: calc(1 * var(--u));
  white-space: nowrap;
}

.pp-holiday-card {
  background: #FFFFFF;
  border-radius: calc(12 * var(--u));
  padding: calc(10 * var(--u));
  display: flex;
  flex-direction: column;
  gap: calc(8 * var(--u));
  box-shadow: 0 calc(2 * var(--u)) calc(8 * var(--u)) rgba(15, 23, 42, 0.06);
  flex-shrink: 0;
}
.pp-holiday-card.highlight {
  background: linear-gradient(135deg, #1C1F24 0%, #262930 100%);
  border: calc(1.3 * var(--u)) solid rgba(74, 222, 128, 0.45);
  box-shadow: 0 calc(8 * var(--u)) calc(22 * var(--u)) rgba(12, 18, 28, 0.24);
}
.pp-holiday-top {
  display: flex;
  gap: calc(10 * var(--u));
}
.pp-holiday-thumb {
  width: calc(82 * var(--u));
  height: calc(82 * var(--u));
  border-radius: calc(10 * var(--u));
  object-fit: cover;
  flex-shrink: 0;
}
.pp-holiday-details {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: calc(3.5 * var(--u));
}
.pp-holiday-eyebrow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: calc(6 * var(--u));
}
.pp-eyebrow-left {
  display: flex;
  align-items: center;
  gap: calc(5 * var(--u));
  font-size: calc(11.5 * var(--u));
  font-weight: 600;
  color: #646B76;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pp-holiday-card.highlight .pp-eyebrow-left {
  color: rgba(255, 255, 255, 0.74);
}
.pp-mini-flag {
  width: calc(16 * var(--u));
  height: calc(11 * var(--u));
  border-radius: calc(2.5 * var(--u));
  overflow: hidden;
  flex-shrink: 0;
}
.pp-drop-badge {
  padding: calc(2.5 * var(--u)) calc(7 * var(--u));
  border-radius: calc(7 * var(--u));
  background: #172E24;
  color: #4ADE80;
  border: calc(1 * var(--u)) solid rgba(74, 222, 128, 0.4);
  font-size: calc(11 * var(--u));
  font-weight: 800;
  white-space: nowrap;
  flex-shrink: 0;
}
.pp-drop-badge.light {
  background: #D9F0E0;
  color: #0D5C3B;
  border-color: rgba(13, 92, 59, 0.2);
}
.pp-hotel-name {
  font-size: calc(14 * var(--u));
  font-weight: 700;
  color: #111317;
  line-height: 1.22;
}
.pp-holiday-card.highlight .pp-hotel-name {
  color: rgba(255, 255, 255, 0.96);
}
.pp-stars-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: calc(5 * var(--u));
  font-size: calc(11.5 * var(--u));
  font-weight: 600;
  color: #5D6470;
}
.pp-holiday-card.highlight .pp-stars-row {
  color: rgba(255, 255, 255, 0.74);
}
.pp-stars {
  color: #B8870A;
  letter-spacing: calc(0.5 * var(--u));
}
.pp-holiday-card.highlight .pp-stars {
  color: #E2BE62;
}
.pp-roundtrip-pill {
  padding: calc(2 * var(--u)) calc(7 * var(--u));
  border-radius: calc(6 * var(--u));
  background: #FEF0DA;
  color: #9E5705;
  font-size: calc(10.5 * var(--u));
  font-weight: 800;
}
.pp-savings-line {
  font-size: calc(11.5 * var(--u));
  font-weight: 700;
  color: #4ADE80;
}
.pp-holiday-foot {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: calc(6 * var(--u));
  flex-wrap: nowrap;
}
.pp-board-meta {
  font-size: calc(11 * var(--u));
  font-weight: 600;
  color: #646B76;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pp-holiday-card.highlight .pp-board-meta {
  color: rgba(255, 255, 255, 0.78);
}
.pp-price-wrap {
  display: inline-flex;
  align-items: baseline;
  gap: calc(2.5 * var(--u));
  white-space: nowrap;
  flex-shrink: 0;
}
.pp-price-val {
  font-size: calc(15 * var(--u));
  font-weight: 800;
  color: #111317;
  white-space: nowrap;
}
.pp-two-col .pp-price-val {
  font-size: calc(14 * var(--u));
}
.pp-price-val.green {
  color: #4ADE80;
}
.pp-price-unit {
  font-size: calc(10 * var(--u));
  font-weight: 600;
  color: #7A808B;
  white-space: nowrap;
}
.pp-holiday-card.highlight .pp-price-unit {
  color: rgba(255, 255, 255, 0.65);
}

.pp-term-strip {
  display: flex;
  gap: calc(6 * var(--u));
  overflow: hidden;
  padding-top: calc(2 * var(--u));
  border-top: calc(1 * var(--u)) solid rgba(255, 255, 255, 0.1);
}
.pp-term-pill {
  padding: calc(5.5 * var(--u)) calc(8.5 * var(--u));
  border-radius: calc(8 * var(--u));
  background: rgba(255, 255, 255, 0.08);
  border: calc(1 * var(--u)) solid rgba(255, 255, 255, 0.12);
  color: rgba(255, 255, 255, 0.84);
  font-size: calc(10 * var(--u));
  font-weight: 600;
  white-space: nowrap;
  flex-shrink: 0;
}
.pp-term-pill.primary {
  background: rgba(255, 194, 77, 0.16);
  border-color: rgba(255, 194, 77, 0.5);
  color: #FFC24D;
  font-weight: 700;
}
"""


def _svg_icon(name: str, cls: str = "pp-tab-icon") -> str:
    paths = {
        "map": '<path d="M3 6.5L9 4l6 2.5L21 4v13.5L15 20l-6-2.5L3 20V6.5z" fill="currentColor" opacity="0.22"/><path d="M3 6.5L9 4l6 2.5L21 4v13.5L15 20l-6-2.5L3 20V6.5zM9 4v13.5M15 6.5V20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/>',
        "list": '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
        "umbrella": '<path d="M12 3a9 9 0 0 1 9 9H3a9 9 0 0 1 9-9z" fill="currentColor" opacity="0.24"/><path d="M12 3a9 9 0 0 1 9 9H3a9 9 0 0 1 9-9zm0 9v6.5a2 2 0 0 1-4 0" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
        "person": '<circle cx="12" cy="8" r="4" fill="currentColor"/><path d="M4.5 20c1.4-3.8 4.4-5.5 7.5-5.5s6.1 1.7 7.5 5.5" fill="currentColor"/>',
        "search": '<circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M16 16l4.5 4.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
        "sliders": '<path d="M4 7h16M4 12h16M4 17h16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="9" cy="7" r="2.2" fill="currentColor"/><circle cx="15" cy="12" r="2.2" fill="currentColor"/><circle cx="10" cy="17" r="2.2" fill="currentColor"/>',
        "pin": '<path d="M12 21s6-5.6 6-10.5a6 6 0 1 0-12 0C6 15.4 12 21 12 21z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="10.5" r="2" fill="currentColor"/>',
        "flame": '<path d="M12 2c2 3.2 5.5 5.4 5.5 10a5.5 5.5 0 1 1-11 0c0-2.5 1.3-4.6 2.8-6.2.1 1.5.8 2.4 1.8 2.7C10.5 6.3 11 4.2 12 2z" fill="currentColor"/>',
        "sparkle": '<path d="M12 2l2.3 6.7L21 11l-6.7 2.3L12 20l-2.3-6.7L3 11l6.7-2.3L12 2z" fill="currentColor"/>',
        "runner": '<circle cx="14.5" cy="5.5" r="2.2" fill="currentColor"/><path d="M7 11.5l4-1.5 3.5 1.8 3-1.3M11 10l-1.5 5 4.5 4.5M9.5 15l-4.5 3.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
        "chev": '<path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
    }
    return f'<svg class="{cls}" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">{paths[name]}</svg>'


def _poster_art_svg(kind: str) -> str:
    if kind == "standup":
        return (
            '<svg class="pp-poster-svg" viewBox="0 0 180 240" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">'
            '<defs>'
            '<linearGradient id="pa-su" x1="0" y1="0" x2="1" y2="1">'
            '<stop offset="0%" stop-color="#3B103A"/><stop offset="55%" stop-color="#7D1D48"/><stop offset="100%" stop-color="#1E0B24"/>'
            '</linearGradient>'
            '<radialGradient id="pa-su-glow" cx="50%" cy="32%" r="52%">'
            '<stop offset="0%" stop-color="#FFD166" stop-opacity="0.72"/><stop offset="100%" stop-color="#FFD166" stop-opacity="0"/>'
            '</radialGradient>'
            '</defs>'
            '<rect width="180" height="240" fill="url(#pa-su)"/>'
            '<polygon points="90,0 18,240 162,240" fill="url(#pa-su-glow)"/>'
            '<circle cx="36" cy="48" r="14" fill="#FF85A1" opacity="0.22"/>'
            '<circle cx="146" cy="72" r="20" fill="#FFD166" opacity="0.18"/>'
            '<circle cx="132" cy="145" r="11" fill="#F72585" opacity="0.25"/>'
            '<g transform="translate(90,94)">'
            '<rect x="-18" y="-36" width="36" height="54" rx="18" fill="#F8D27D" stroke="#FFF4D6" stroke-width="2.5"/>'
            '<line x1="-14" y1="-16" x2="14" y2="-16" stroke="#8C4A19" stroke-width="2.4"/>'
            '<line x1="-14" y1="-6" x2="14" y2="-6" stroke="#8C4A19" stroke-width="2.4"/>'
            '<line x1="-14" y1="4" x2="14" y2="4" stroke="#8C4A19" stroke-width="2.4"/>'
            '<path d="M-28,-4 A28,28 0 0,0 28,-4" fill="none" stroke="#FFF4D6" stroke-width="3.5" stroke-linecap="round"/>'
            '<line x1="0" y1="24" x2="0" y2="95" stroke="#FFF4D6" stroke-width="4" stroke-linecap="round"/>'
            '</g>'
            '</svg>'
        )
    if kind == "theatre":
        return (
            '<svg class="pp-poster-svg" viewBox="0 0 180 240" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">'
            '<defs>'
            '<linearGradient id="pa-th" x1="0" y1="0" x2="0" y2="1">'
            '<stop offset="0%" stop-color="#5E1224"/><stop offset="50%" stop-color="#350B18"/><stop offset="100%" stop-color="#14070E"/>'
            '</linearGradient>'
            '<radialGradient id="pa-th-glow" cx="50%" cy="46%" r="48%">'
            '<stop offset="0%" stop-color="#F7C96B" stop-opacity="0.72"/><stop offset="100%" stop-color="#F7C96B" stop-opacity="0"/>'
            '</radialGradient>'
            '</defs>'
            '<rect width="180" height="240" fill="url(#pa-th)"/>'
            '<ellipse cx="90" cy="112" rx="68" ry="86" fill="url(#pa-th-glow)"/>'
            '<path d="M0,0 L48,0 C42,88 26,155 18,240 L0,240 Z" fill="#8C1832" opacity="0.92"/>'
            '<path d="M180,0 L132,0 C138,88 154,155 162,240 L180,240 Z" fill="#8C1832" opacity="0.92"/>'
            '<path d="M0,0 Q90,52 180,0 L180,28 Q90,74 0,28 Z" fill="#B52242"/>'
            '<path d="M44,128 C44,74 136,74 136,128" fill="none" stroke="#F8D27D" stroke-width="3.5" opacity="0.9"/>'
            '<circle cx="90" cy="106" r="20" fill="none" stroke="#FFF2CC" stroke-width="2.5" opacity="0.85"/>'
            '</svg>'
        )
    if kind == "cinema":
        return (
            '<svg class="pp-poster-svg" viewBox="0 0 180 240" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">'
            '<defs>'
            '<linearGradient id="pa-ci" x1="0" y1="0" x2="1" y2="1">'
            '<stop offset="0%" stop-color="#0E1C36"/><stop offset="55%" stop-color="#1A3561"/><stop offset="100%" stop-color="#091120"/>'
            '</linearGradient>'
            '</defs>'
            '<rect width="180" height="240" fill="url(#pa-ci)"/>'
            '<polygon points="24,38 180,10 180,148 24,84" fill="#64B6EE" opacity="0.22"/>'
            '<circle cx="88" cy="96" r="42" fill="none" stroke="#73D6FF" stroke-width="5"/>'
            '<circle cx="88" cy="96" r="11" fill="#73D6FF"/>'
            '<circle cx="88" cy="68" r="8" fill="#0E1C36" stroke="#73D6FF" stroke-width="2.5"/>'
            '<circle cx="114" cy="108" r="8" fill="#0E1C36" stroke="#73D6FF" stroke-width="2.5"/>'
            '<circle cx="62" cy="108" r="8" fill="#0E1C36" stroke="#73D6FF" stroke-width="2.5"/>'
            '</svg>'
        )
    return (
        '<svg class="pp-poster-svg" viewBox="0 0 180 240" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">'
        '<defs>'
        '<linearGradient id="pa-jz" x1="0" y1="0" x2="1" y2="1">'
        '<stop offset="0%" stop-color="#291A12"/><stop offset="55%" stop-color="#6B3C1B"/><stop offset="100%" stop-color="#170E09"/>'
        '</linearGradient>'
        '</defs>'
        '<rect width="180" height="240" fill="url(#pa-jz)"/>'
        '<circle cx="90" cy="98" r="54" fill="#18120F" stroke="#F4B956" stroke-width="3"/>'
        '<circle cx="90" cy="98" r="38" fill="none" stroke="rgba(244,185,86,0.38)" stroke-width="2"/>'
        '<circle cx="90" cy="98" r="16" fill="#E68A2E"/>'
        '<circle cx="90" cy="98" r="4" fill="#18120F"/>'
        '</svg>'
    )


def _flag_svg(country: str) -> str:
    flags = {
        "gr": (
            '<rect width="24" height="16" fill="#0D5EAF"/>'
            '<rect y="2" width="24" height="2" fill="#FFFFFF"/><rect y="6" width="24" height="2" fill="#FFFFFF"/>'
            '<rect y="10" width="24" height="2" fill="#FFFFFF"/><rect y="14" width="24" height="2" fill="#FFFFFF"/>'
            '<rect width="10" height="10" fill="#0D5EAF"/>'
            '<rect x="4" width="2" height="10" fill="#FFFFFF"/><rect y="4" width="10" height="2" fill="#FFFFFF"/>'
        ),
        "es": (
            '<rect width="24" height="16" fill="#C60B1E"/>'
            '<rect y="4" width="24" height="8" fill="#FFC400"/>'
        ),
        "it": (
            '<rect width="8" height="16" fill="#009246"/>'
            '<rect x="8" width="8" height="16" fill="#FFFFFF"/>'
            '<rect x="16" width="8" height="16" fill="#CE2B37"/>'
        ),
        "pt": (
            '<rect width="10" height="16" fill="#006600"/>'
            '<rect x="10" width="14" height="16" fill="#FF0000"/>'
            '<circle cx="10" cy="8" r="2.8" fill="#FFCC00"/>'
        ),
        "tr": (
            '<rect width="24" height="16" fill="#E30A17"/>'
            '<circle cx="10" cy="8" r="4" fill="#FFFFFF"/>'
            '<circle cx="11.2" cy="8" r="3.2" fill="#E30A17"/>'
            '<circle cx="14.5" cy="8" r="1.2" fill="#FFFFFF"/>'
        ),
        "cy": (
            '<rect width="24" height="16" fill="#FFFFFF"/>'
            '<path d="M7,9 C10,6 15,6 18,7 L15,11 C12,12 9,11 7,9 Z" fill="#D57800"/>'
            '<path d="M8,13 Q12,11 16,13" fill="none" stroke="#4E5B31" stroke-width="1.4"/>'
        ),
        "hr": (
            '<rect width="24" height="5.3" fill="#FF0000"/>'
            '<rect y="5.3" width="24" height="5.4" fill="#FFFFFF"/>'
            '<rect y="10.7" width="24" height="5.3" fill="#171796"/>'
            '<rect x="9.5" y="5" width="5" height="6" rx="1" fill="#FF0000" stroke="#FFFFFF" stroke-width="0.6"/>'
        ),
    }
    return f'<svg viewBox="0 0 24 16" preserveAspectRatio="xMidYMid slice" width="100%" height="100%">{flags[country]}</svg>'


def _flip_clock(time_str: str, dark_colon: bool = False) -> str:
    h, m = time_str.split(":")
    cls = "pp-flip-clock dark-colon" if dark_colon else "pp-flip-clock"
    return (
        f'<div class="{cls}">'
        f'<span class="pp-flip-digit">{h[0]}</span>'
        f'<span class="pp-flip-digit">{h[1]}</span>'
        f'<span class="pp-flip-colon">:</span>'
        f'<span class="pp-flip-digit">{m[0]}</span>'
        f'<span class="pp-flip-digit">{m[1]}</span>'
        f"</div>"
    )


def _tab_bar(active_tab: str, show_category_pill: bool = True, active_segment: str = "Lokalne") -> str:
    tabs = [
        ("map", "Mapa", "map"),
        ("list", "Lista", "list"),
        ("holidays", "Wycieczki", "umbrella"),
        ("profile", "Profil", "person"),
    ]
    items = []
    for key, label, icon in tabs:
        cls = "pp-tab-item active" if key == active_tab else "pp-tab-item"
        items.append(f'<div class="{cls}">{_svg_icon(icon)}<span class="pp-tab-label">{label}</span></div>')

    cat_html = ""
    if show_category_pill:
        lok_cls = "pp-cat-seg active" if active_segment == "Lokalne" else "pp-cat-seg"
        eur_cls = "pp-cat-seg active" if active_segment == "Europa" else "pp-cat-seg"
        cat_html = (
            '<div class="pp-cat-pill">'
            f'<span class="{lok_cls}">Lokalne</span>'
            f'<span class="{eur_cls}">Europa</span>'
            "</div>"
        )

    return f'<div class="pp-bottom-chrome">{cat_html}<div class="pp-tab-bar">{"".join(items)}</div></div>'


def _signal_badge(text: str, variant: str, icon: str = "flame") -> str:
    icon_svg = _svg_icon(icon, "pp-sig-ic")
    return (
        f'<span class="pp-signal pp-signal-{variant}">'
        f'<span style="width:calc(10*var(--u));height:calc(10*var(--u));display:inline-flex;">{icon_svg}</span>'
        f"{text}</span>"
    )


def _render_slide_1(mode: str, project_root: str) -> str:
    is_wide = mode in WIDE_MODES
    map_svg = render_warsaw_map_svg(wide=is_wide)
    chev = '<span style="width:calc(12*var(--u));height:calc(12*var(--u));display:inline-flex;">' + _svg_icon("chev", "") + "</span>"

    filters = (
        '<div class="pp-floating-top">'
        f'<div class="pp-frost-pill">Dziś {chev}</div>'
        f'<div class="pp-frost-pill">Warszawa {chev}</div>'
        '<div class="pp-frost-pill active">Filmy<span class="pp-count-badge">284</span></div>'
        '<div class="pp-frost-pill">Muzyka<span class="pp-count-badge">96</span></div>'
        '<div class="pp-frost-pill">Teatr<span class="pp-count-badge">18</span></div>'
        '<div class="pp-frost-pill">Restauracje</div>'
        "</div>"
    )

    dock = ""
    if is_wide:
        concert_uri = asset_data_uri("site/assets/card-concert.webp", project_root)
        pin_ic = '<span style="width:calc(13*var(--u));height:calc(13*var(--u));display:inline-flex;">' + _svg_icon("pin", "") + "</span>"
        dock = (
            '<div class="pp-story-dock">'
            f'<img class="pp-story-photo" src="{concert_uri}" alt=""/>'
            '<div class="pp-story-body">'
            f'<div class="pp-badge-row">{_signal_badge("POPULARNE", "gold-light", "flame")}<span class="pp-tag-light">MUZYKA</span></div>'
            '<div class="pp-story-title">Koncert w Warszawie</div>'
            '<div class="pp-story-time-row">'
            '<div class="pp-story-meta">Piątek, 15 maja</div>'
            f'{_flip_clock("19:00", dark_colon=True)}'
            "</div>"
            f'<div class="pp-story-meta">{pin_ic}<span>PGE Narodowy, Warszawa</span></div>'
            '<div class="pp-blue-cta">Strona wydarzenia ↗</div>'
            "</div>"
            "</div>"
        )

    return (
        f'<div class="pp-map-fill">{map_svg}</div>'
        f"{filters}"
        f"{dock}"
        f'{_tab_bar("map", show_category_pill=True, active_segment="Lokalne")}'
    )


def _event_card(
    poster_html: str,
    clock: str,
    title: str,
    venue: str,
    signal_html: str,
    tag: str,
    highlight: bool = False,
    cta_text: str | None = None,
) -> str:
    card_cls = "pp-event-card highlight" if highlight else "pp-event-card"
    tag_cls = "pp-tag-dark" if highlight else "pp-tag-light"
    pin_ic = '<span style="width:calc(12*var(--u));height:calc(12*var(--u));display:inline-flex;">' + _svg_icon("pin", "") + "</span>"
    cta_html = ""
    if cta_text:
        pill_cls = "pp-ticket-pill" if highlight else "pp-ticket-pill subtle"
        cta_html = f'<div class="pp-ticket-row"><span class="{pill_cls}">{cta_text}</span></div>'
    return (
        f'<div class="{card_cls}">'
        f'<div class="pp-event-poster">{poster_html}'
        f'<div class="pp-poster-scrim">{_flip_clock(clock)}</div></div>'
        '<div class="pp-event-info">'
        f'<div class="pp-event-title">{title}</div>'
        f'<div class="pp-event-venue">{pin_ic}<span>{venue}</span></div>'
        f'<div class="pp-badge-row">{signal_html}<span class="{tag_cls}">{tag}</span></div>'
        f"{cta_html}"
        "</div>"
        "</div>"
    )


def _render_slide_2(mode: str, project_root: str) -> str:
    is_wide = mode in WIDE_MODES
    clean = mode == "header_clean"
    hero_uri = asset_data_uri("tmp/slides/concert.jpg", project_root)
    concert_uri = asset_data_uri("site/assets/card-concert.webp", project_root)

    search_ic = '<span style="width:calc(16*var(--u));height:calc(16*var(--u));display:inline-flex;">' + _svg_icon("search", "") + "</span>"
    chev = '<span style="width:calc(11*var(--u));height:calc(11*var(--u));display:inline-flex;">' + _svg_icon("chev", "") + "</span>"

    filter_bar = (
        '<div class="pp-filter-bar">'
        '<div class="pp-filter-row">'
        f'<div class="pp-circle-btn">{search_ic}</div>'
        f'<div class="pp-white-pill">Od dziś {chev}</div>'
        f'<div class="pp-white-pill">Warszawa {chev}</div>'
        '<div class="pp-white-pill active-blue">Muzyka <span class="pp-inline-badge">142</span></div>'
        '<div class="pp-white-pill">Komedia <span class="pp-inline-badge">48</span></div>'
        '<div class="pp-white-pill">Teatr <span class="pp-inline-badge">31</span></div>'
        "</div>"
        "</div>"
    )

    hero_cls = "pp-hero-banner wide" if is_wide else "pp-hero-banner"
    hero = (
        f'<div class="{hero_cls}">'
        f'<img src="{hero_uri}" alt=""/>'
        '<div class="pp-hero-scrim">'
        f'<div>{_signal_badge("POPULARNE", "gold-dark", "flame")}</div>'
        '<div class="pp-hero-row">'
        '<div><div class="pp-hero-title">Letnia Trasa Koncertowa</div>'
        '<div class="pp-hero-sub">15 maj · PGE Narodowy · Warszawa</div></div>'
        '<div class="pp-gold-chev">›</div>'
        "</div>"
        "</div>"
        "</div>"
    )

    cta_primary = None if clean else "Kup bilet ↗"
    card_today_1 = _event_card(
        f'<img src="{concert_uri}" alt=""/>',
        "19:00",
        "Nocny Koncert Live – Warszawa",
        "Klub Stodoła, Warszawa",
        _signal_badge("POPULARNE", "gold-dark", "flame"),
        "MUZYKA",
        highlight=True,
        cta_text=cta_primary,
    )
    card_today_2 = _event_card(
        _poster_art_svg("standup"),
        "20:30",
        "Wieczór Stand-up: Nowy Program",
        "Teatr Palladium, Warszawa",
        _signal_badge("NOWE", "sky-light", "sparkle"),
        "KOMEDIA",
        highlight=False,
    )
    card_today_3 = _event_card(
        _poster_art_svg("cinema"),
        "21:15",
        "Wieczór Kina Niezależnego",
        "Kino Muranów, Warszawa",
        _signal_badge("POLECANE", "gold-light", "sparkle"),
        "FILMY",
        highlight=False,
    )
    card_future_1 = _event_card(
        f'<img src="{hero_uri}" alt=""/>',
        "20:00",
        "Jesienna Trasa Koncertowa – Finał",
        "COS Torwar, Warszawa",
        _signal_badge("POLECANE", "gold-light", "sparkle"),
        "MUZYKA",
        highlight=False,
        cta_text=cta_primary,
    )
    card_future_2 = _event_card(
        _poster_art_svg("theatre"),
        "19:30",
        "Premiera Teatralna: Jesień 2026",
        "Teatr Narodowy, Warszawa",
        _signal_badge("NOWE", "sky-light", "sparkle"),
        "TEATR",
        highlight=False,
    )
    card_future_3 = _event_card(
        _poster_art_svg("jazz"),
        "20:30",
        "Jazz Club: Koncert Kameralny",
        "Jassmine, Warszawa",
        _signal_badge("POPULARNE", "gold-light", "flame"),
        "MUZYKA",
        highlight=False,
    )

    if is_wide:
        body = (
            '<div class="pp-two-col">'
            '<div class="pp-col-stack">'
            '<div class="pp-day-header"><span>Dziś</span></div>'
            f"{card_today_1}{card_today_2}{card_today_3}"
            "</div>"
            '<div class="pp-col-stack">'
            '<div class="pp-day-header"><span>18 wrz, Piątek</span><span class="pp-day-horizon">365 dni</span></div>'
            f"{card_future_1}{card_future_2}{card_future_3}"
            "</div>"
            "</div>"
        )
    else:
        body = (
            '<div class="pp-day-header"><span>Dziś</span></div>'
            f"{card_today_1}{card_today_2}"
            '<div class="pp-day-header"><span>18 wrz, Piątek</span><span class="pp-day-horizon">365 dni</span></div>'
            f"{card_future_1}"
        )

    return (
        f"{filter_bar}"
        f'<div class="pp-feed">{hero}{body}</div>'
        f'{_tab_bar("list", show_category_pill=True, active_segment="Lokalne")}'
    )


def _calendar_grid(clean: bool = False) -> str:
    entries = [
        None, None, None,
        (1, "06:40", "306 zł", "mid", False),
        (2, "14:20", "596 zł", "high", False),
        (3, "11:15", "528 zł", "high", False),
        (4, "19:30", "342 zł", "mid", False),
        (5, "07:10", "188 zł", "low", False),
        (6, "13:05", "162 zł", "low", False),
        (7, "06:40", "157 zł", "low", False),
        (8, "15:10", "284 zł", "mid", False),
        (9, "18:25", "498 zł", "high", False),
        (10, "10:40", "564 zł", "high", False),
        (11, "19:15", "318 zł", "mid", False),
        (12, "06:40", "174 zł", "low", False),
        (13, "12:30", "149 zł", "low", False),
        (14, "06:40", "134 zł", "low", True),
        (15, "15:20", "188 zł", "low", False),
        (16, "18:10", "306 zł", "mid", False),
        (17, "09:50", "596 zł", "high", False),
        (18, "19:00", "324 zł", "mid", False),
        (19, "06:40", "168 zł", "low", False),
        (20, "11:30", "157 zł", "low", False),
        (21, "06:40", "144 zł", "low", False),
        (22, "14:50", "292 zł", "mid", False),
        (23, "17:40", "468 zł", "high", False),
        (24, "10:20", "512 zł", "high", False),
        (25, "19:15", "278 zł", "mid", False),
        (26, "06:40", "152 zł", "low", False),
        (27, "12:15", "144 zł", "low", False),
        (28, "07:05", "168 zł", "low", False),
        (29, "15:40", "295 zł", "mid", False),
        (30, "18:20", "484 zł", "high", False),
        (31, "10:15", "518 zł", "high", False),
        None,
    ]
    cells = []
    for item in entries:
        if item is None:
            cells.append('<div class="pp-cal-cell empty"></div>')
            continue
        day, hr, price, tier, best = item
        cls = f"pp-cal-cell {tier}" + (" best" if best else "")
        price_str = "Bezpośr." if clean else price
        cells.append(
            f'<div class="{cls}">'
            f'<span class="pp-cal-day">{day}</span>'
            f'<span class="pp-cal-hr">{hr}</span>'
            f'<span class="pp-cal-price">{price_str}</span>'
            "</div>"
        )
    return "".join(cells)


def _render_slide_3(mode: str, project_root: str) -> str:
    is_wide = mode in WIDE_MODES
    clean = mode == "header_clean"
    vlc_uri = asset_data_uri("_internal/city-thumbs-cache/valencia-spain.webp", project_root)
    es_uri = asset_data_uri("ios/PanPeryskop/Assets.xcassets/Holidays/holiday_country_hiszpania.imageset/holiday_country_hiszpania.jpg", project_root)

    calendar_block = (
        '<div class="pp-cal-head">'
        '<div class="pp-cal-city">'
        f'<img class="pp-cal-thumb" src="{vlc_uri}" alt=""/>'
        '<div><div class="pp-cal-title">Walencja · WAW → VLC</div>'
        '<div class="pp-cal-sub">Loty bezpośrednie · październik 2026</div></div>'
        "</div>"
        "</div>"
        '<div class="pp-cal-month-row">'
        '<div class="pp-cal-month">‹ &nbsp; Październik 2026 &nbsp; ›</div>'
        '<div class="pp-legend">'
        '<span><i class="pp-dot" style="background:#14803D;"></i>Niskie</span>'
        '<span><i class="pp-dot" style="background:#B5540A;"></i>Średnie</span>'
        '<span><i class="pp-dot" style="background:#BA1C1C;"></i>Wysokie</span>'
        "</div>"
        "</div>"
        '<div class="pp-cal-weekdays"><span>Pn</span><span>Wt</span><span>Śr</span><span>Cz</span><span>Pt</span><span>So</span><span>Nd</span></div>'
        f'<div class="pp-cal-grid">{_calendar_grid(clean=clean)}</div>'
    )

    summary = (
        ""
        if clean
        else '<div class="pp-summary-bar"><span>Najtańszy lot: śr. 14 paź · 06:40</span><span class="pp-summary-price">134 zł</span></div>'
    )
    cta = '<div class="pp-blue-cta">Sprawdź loty i hotele</div>'

    if is_wide:
        map_svg = render_europe_map_svg(highlight_route=None, wide=True)
        hotel_price = "4★ w centrum · świetna lokalizacja" if clean else "4★ w centrum · od 240 zł / noc"
        hotel_card = (
            '<div class="pp-hotel-mini">'
            f'<img src="{es_uri}" alt=""/>'
            '<div style="flex:1;"><div style="font-size:calc(13.5*var(--u));font-weight:700;color:#111317;">Hotele w Walencji</div>'
            f'<div style="font-size:calc(11.5*var(--u));color:#646B76;margin-top:calc(2*var(--u));">{hotel_price}</div></div>'
            '<span style="color:#007AFF;font-weight:700;font-size:calc(12.5*var(--u));">Zobacz ›</span>'
            "</div>"
        )
        return (
            '<div class="pp-split-pane">'
            '<div class="pp-pane-left">'
            f'<div class="pp-map-fill">{map_svg}</div>'
            '<div class="pp-floating-top">'
            '<div class="pp-frost-pill">Warszawa · WAW</div>'
            '<div class="pp-frost-pill active">City break</div>'
            "</div>"
            "</div>"
            f'<div class="pp-pane-right">{calendar_block}{hotel_card}{summary}{cta}</div>'
            "</div>"
        )

    map_svg = render_europe_map_svg(highlight_route=None, wide=False)
    return (
        f'<div class="pp-citybreak-top">{map_svg}</div>'
        '<div class="pp-citybreak-sheet">'
        '<div class="pp-grabber"></div>'
        f"{calendar_block}{summary}{cta}"
        "</div>"
    )


def _flight_strip_html(days: list[dict], clean: bool = False) -> str:
    items = []
    for d in days:
        kind = d.get("kind", "normal")
        if kind == "event":
            ic_html = ""
            if d.get("icon") == "runner":
                ic_html = '<span style="width:calc(13*var(--u));height:calc(13*var(--u));color:#B81D9C;display:inline-flex;">' + _svg_icon("runner", "") + "</span>"
            items.append(
                '<div class="pp-strip-day event-day">'
                f"{ic_html}"
                f'<span class="pp-strip-event-tag">{d["label"]}</span>'
                f'<span class="pp-strip-event-sub">{d["date"]}</span>'
                f'<span class="pp-strip-wd">{d["time"]}</span>'
                "</div>"
            )
            continue
        cls = "pp-strip-day selected" if kind == "selected" else "pp-strip-day"
        star = '<span class="pp-strip-star">★</span>' if kind == "selected" else ""
        price_val = "Lot" if clean else d["price"]
        items.append(
            f'<div class="{cls}">'
            f"{star}"
            f'<span class="pp-strip-date">{d["date"]}</span>'
            f'<span class="pp-strip-wd">{d["wd"]}</span>'
            f'<span class="pp-strip-hr">{d["time"]}</span>'
            f'<span class="pp-strip-price">{price_val}</span>'
            "</div>"
        )
    return f'<div class="pp-flight-strip">{"".join(items)}</div>'


def _render_slide_4(mode: str, project_root: str) -> str:
    is_wide = mode in WIDE_MODES
    clean = mode == "header_clean"
    ars_uri = asset_data_uri("ios/PanPeryskop/Resources/Crests/359.webp", project_root)
    che_uri = asset_data_uri("ios/PanPeryskop/Resources/Crests/363.webp", project_root)
    stadium_svg = render_stadium_map_svg(wide=is_wide)
    route_svg = render_europe_map_svg(highlight_route=("POZ", "LTN"), airline_color="#C6007E", wide=is_wide)
    route_caption = '<div class="pp-route-overlay">Poznań (POZ) → Londyn (LTN)</div>'
    chev = '<span style="width:calc(11*var(--u));height:calc(11*var(--u));display:inline-flex;">' + _svg_icon("chev", "") + "</span>"

    match_header = (
        '<div class="pp-match-header">'
        '<div class="pp-grabber"></div>'
        '<div class="pp-league-label">English Premier League</div>'
        '<div class="pp-match-row">'
        f'<div class="pp-team-box"><img class="pp-crest" src="{ars_uri}" alt=""/><div><div class="pp-team-code">ARS</div><div class="pp-team-name">Arsenal FC</div></div></div>'
        '<div class="pp-kickoff"><div class="pp-kickoff-date">19.10</div><div class="pp-kickoff-time">20:00</div></div>'
        f'<div class="pp-team-box away"><div><div class="pp-team-code">CHE</div><div class="pp-team-name">Chelsea FC</div></div><img class="pp-crest" src="{che_uri}" alt=""/></div>'
        "</div>"
        "</div>"
    )

    strip_days = [
        {"date": "17.10", "wd": "sob.", "time": "11:40", "price": "119 zł"},
        {"date": "18.10", "wd": "niedz.", "time": "11:40", "price": "159 zł", "kind": "selected"},
        {"label": "MECZ", "date": "19.10", "time": "20:00", "kind": "event"},
        {"date": "20.10", "wd": "wt.", "time": "08:15", "price": "149 zł", "kind": "selected"},
        {"date": "21.10", "wd": "śr.", "time": "08:00", "price": "429 zł"},
    ]
    cta_price = "" if clean else "308 zł"
    cta_btn = f'<div class="pp-airline-cta" style="background:#C6007E;"><span>Kup lot</span><span>{cta_price}</span></div>'

    if is_wide:
        return (
            '<div class="pp-split-pane even">'
            '<div class="pp-pane-left" style="background:#FFFFFF;">'
            f"{match_header}"
            '<div class="pp-trip-body">'
            '<div class="pp-venue-line"><strong>Emirates Stadium</strong>, Londyn, Wielka Brytania</div>'
            f'<div class="pp-map-card wide-tall">{stadium_svg}</div>'
            '<div class="pp-info-tiles">'
            '<div class="pp-info-tile"><div class="pp-info-tile-k">Pojemność stadionu</div><div class="pp-info-tile-v">60 704 miejsc</div></div>'
            '<div class="pp-info-tile"><div class="pp-info-tile-k">Dojazd z centrum</div><div class="pp-info-tile-v">18 min metrem</div></div>'
            "</div>"
            '<div class="pp-blue-cta">Zobacz więcej</div>'
            "</div>"
            "</div>"
            '<div class="pp-pane-right">'
            f'<div class="pp-section-bar"><span>WYBIERZ LOT</span><span class="pp-section-right">Samolot {chev}</span></div>'
            f'<div class="pp-map-card wide-tall">{route_svg}{route_caption}</div>'
            '<div class="pp-dist-row"><span>Londyn · 37 km od centrum</span><span class="pp-link-blue">Jak dojechać</span></div>'
            '<div class="pp-dots"><span class="active"></span><span></span><span></span></div>'
            f"{_flight_strip_html(strip_days, clean=clean)}"
            '<div class="pp-summary-bar"><span>Wylot 18.10 (POZ → LTN) · Powrót 20.10</span><span class="pp-summary-price">2 loty</span></div>'
            f"{cta_btn}"
            "</div>"
            "</div>"
        )

    return (
        '<div class="pp-trip-sheet">'
        f"{match_header}"
        '<div class="pp-trip-body">'
        '<div class="pp-venue-line"><strong>Emirates Stadium</strong>, Londyn, Wielka Brytania</div>'
        f'<div class="pp-map-card">{stadium_svg}</div>'
        '<div class="pp-blue-cta">Zobacz więcej</div>'
        f'<div class="pp-section-bar"><span>WYBIERZ LOT</span><span class="pp-section-right">Samolot {chev}</span></div>'
        f'<div class="pp-map-card tall">{route_svg}{route_caption}</div>'
        '<div class="pp-dist-row"><span>Londyn · 37 km od centrum</span><span class="pp-link-blue">Jak dojechać</span></div>'
        '<div class="pp-dots"><span class="active"></span><span></span><span></span></div>'
        f"{_flight_strip_html(strip_days, clean=clean)}"
        f"{cta_btn}"
        "</div>"
        "</div>"
    )


def _render_slide_5(mode: str, project_root: str) -> str:
    _ = project_root
    is_wide = mode in WIDE_MODES
    clean = mode == "header_clean"
    run_svg = render_run_route_map_svg(wide=is_wide)
    route_svg = render_europe_map_svg(highlight_route=("WAW", "VLC"), airline_color="#0D48BD", wide=is_wide)
    route_caption = '<div class="pp-route-overlay">Warszawa (WAW) → Walencja (VLC)</div>'
    chev = '<span style="width:calc(11*var(--u));height:calc(11*var(--u));display:inline-flex;">' + _svg_icon("chev", "") + "</span>"

    run_header = (
        '<div class="pp-run-header">'
        '<div class="pp-grabber"></div>'
        '<div class="pp-run-row">'
        '<div class="pp-run-title-wrap">'
        f'<div class="pp-run-icon"><span style="width:calc(20*var(--u));height:calc(20*var(--u));display:inline-flex;">{_svg_icon("runner", "")}</span></div>'
        '<div><div class="pp-run-name">Valencia Half Marathon</div><div class="pp-run-dist">21.1 km</div></div>'
        "</div>"
        '<div class="pp-run-date">18.10</div>'
        "</div>"
        "</div>"
    )

    dist_meta = (
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:calc(8*var(--u));">'
        '<div style="display:flex;align-items:center;gap:calc(6*var(--u));font-size:calc(12.5*var(--u));color:#5C626E;">'
        '<span>Dystans:</span><span class="pp-tag-light" style="color:#B5540A;background:#FEF2E4;">21.1 km</span>'
        "</div>"
        '<div class="pp-venue-line">Walencja, Hiszpania</div>'
        "</div>"
    )

    strip_days = [
        {"date": "16.10", "wd": "pt.", "time": "18:55", "price": "148 zł"},
        {"date": "17.10", "wd": "sob.", "time": "12:15", "price": "119 zł", "kind": "selected"},
        {"label": "BIEG", "date": "18.10", "time": "08:30", "kind": "event", "icon": "runner"},
        {"date": "19.10", "wd": "pon.", "time": "21:45", "price": "169 zł", "kind": "selected"},
        {"date": "20.10", "wd": "wt.", "time": "07:05", "price": "238 zł"},
    ]
    cta_price = "" if clean else "288 zł"
    cta_btn = f'<div class="pp-airline-cta" style="background:#0D48BD;"><span>Kup lot</span><span>{cta_price}</span></div>'

    if is_wide:
        return (
            '<div class="pp-split-pane even">'
            '<div class="pp-pane-left" style="background:#FFFFFF;">'
            f"{run_header}"
            '<div class="pp-trip-body">'
            f"{dist_meta}"
            f'<div class="pp-map-card wide-tall">{run_svg}</div>'
            '<div class="pp-info-tiles">'
            '<div class="pp-info-tile"><div class="pp-info-tile-k">Profil trasy</div><div class="pp-info-tile-v">Płaska i szybka</div></div>'
            '<div class="pp-info-tile"><div class="pp-info-tile-k">Certyfikat</div><div class="pp-info-tile-v">World Athletics</div></div>'
            "</div>"
            '<div class="pp-blue-cta">Zobacz więcej</div>'
            "</div>"
            "</div>"
            '<div class="pp-pane-right">'
            f'<div class="pp-section-bar"><span>WYBIERZ LOT</span><span class="pp-section-right">Samolot {chev}</span></div>'
            f'<div class="pp-map-card wide-tall">{route_svg}{route_caption}</div>'
            '<div class="pp-dist-row"><span>Walencja · 11 km od centrum</span><span class="pp-link-blue">Jak dojechać</span></div>'
            '<div class="pp-dots"><span class="active"></span><span></span></div>'
            f"{_flight_strip_html(strip_days, clean=clean)}"
            '<div class="pp-summary-bar"><span>Wylot 17.10 (WAW → VLC) · Powrót 19.10</span><span class="pp-summary-price">2 loty</span></div>'
            f"{cta_btn}"
            "</div>"
            "</div>"
        )

    return (
        '<div class="pp-trip-sheet">'
        f"{run_header}"
        '<div class="pp-trip-body">'
        f"{dist_meta}"
        f'<div class="pp-map-card">{run_svg}</div>'
        '<div class="pp-blue-cta">Zobacz więcej</div>'
        f'<div class="pp-section-bar"><span>WYBIERZ LOT</span><span class="pp-section-right">Samolot {chev}</span></div>'
        f'<div class="pp-map-card tall">{route_svg}{route_caption}</div>'
        '<div class="pp-dist-row"><span>Walencja · 11 km od centrum</span><span class="pp-link-blue">Jak dojechać</span></div>'
        '<div class="pp-dots"><span class="active"></span><span></span></div>'
        f"{_flight_strip_html(strip_days, clean=clean)}"
        f"{cta_btn}"
        "</div>"
        "</div>"
    )


def _country_tile(name: str, flag_code: str, uri: str, price: str | None, tall: bool = False) -> str:
    cls = "pp-country-tile tall" if tall else "pp-country-tile"
    price_html = f'<div class="pp-country-price">{price}</div>' if price else ""
    return (
        f'<div class="{cls}">'
        f'<img src="{uri}" alt=""/>'
        f'<div class="pp-country-flag">{_flag_svg(flag_code)}</div>'
        f'<div class="pp-country-scrim"><div class="pp-country-name">{name}</div>{price_html}</div>'
        "</div>"
    )


def _holiday_card(
    thumb_uri: str,
    flag_code: str,
    location: str,
    title: str,
    stars: str,
    rating: str,
    board_meta: str,
    price: str | None,
    highlight: bool = False,
    drop_badge: str | None = None,
    savings_line: str | None = None,
    round_trip: bool = False,
    terms: list[str] | None = None,
    clean: bool = False,
) -> str:
    card_cls = "pp-holiday-card highlight" if highlight else "pp-holiday-card"
    badge_html = ""
    if drop_badge and not clean:
        b_cls = "pp-drop-badge" if highlight else "pp-drop-badge light"
        badge_html = f'<span class="{b_cls}">{drop_badge}</span>'
    elif highlight and clean:
        badge_html = _signal_badge("HIT", "gold-dark", "flame")

    rt_html = '<span class="pp-roundtrip-pill">Objazdowa</span>' if round_trip else ""
    sav_html = f'<div class="pp-savings-line">{savings_line}</div>' if (savings_line and not clean) else ""
    price_cls = "pp-price-val green" if highlight else "pp-price-val"
    price_html = (
        ""
        if (clean or not price)
        else f'<div class="pp-price-wrap"><span class="{price_cls}">{price}</span><span class="pp-price-unit">/ os.</span></div>'
    )

    terms_html = ""
    if terms:
        pills = []
        for idx, term in enumerate(terms):
            p_cls = "pp-term-pill primary" if idx == 0 else "pp-term-pill"
            pills.append(f'<span class="{p_cls}">{term}</span>')
        terms_html = f'<div class="pp-term-strip">{"".join(pills)}</div>'

    return (
        f'<div class="{card_cls}">'
        '<div class="pp-holiday-top">'
        f'<img class="pp-holiday-thumb" src="{thumb_uri}" alt=""/>'
        '<div class="pp-holiday-details">'
        '<div class="pp-holiday-eyebrow">'
        f'<div class="pp-eyebrow-left"><span class="pp-mini-flag">{_flag_svg(flag_code)}</span><span>{location}</span></div>'
        f"{badge_html}"
        "</div>"
        f'<div class="pp-hotel-name">{title}</div>'
        f'<div class="pp-stars-row"><span class="pp-stars">{stars}</span><span>· {rating}</span>{rt_html}</div>'
        f"{sav_html}"
        f'<div class="pp-holiday-foot"><span class="pp-board-meta">{board_meta}</span>{price_html}</div>'
        "</div>"
        "</div>"
        f"{terms_html}"
        "</div>"
    )


def _render_slide_6(mode: str, project_root: str) -> str:
    is_wide = mode in WIDE_MODES
    clean = mode == "header_clean"

    gr_uri = asset_data_uri("ios/PanPeryskop/Assets.xcassets/Holidays/holiday_country_grecja.imageset/holiday_country_grecja.jpg", project_root)
    es_uri = asset_data_uri("ios/PanPeryskop/Assets.xcassets/Holidays/holiday_country_hiszpania.imageset/holiday_country_hiszpania.jpg", project_root)
    it_uri = asset_data_uri("ios/PanPeryskop/Assets.xcassets/Holidays/holiday_country_wlochy.imageset/holiday_country_wlochy.jpg", project_root)
    pt_uri = asset_data_uri("ios/PanPeryskop/Assets.xcassets/Holidays/holiday_country_portugalia.imageset/holiday_country_portugalia.jpg", project_root)
    tr_uri = asset_data_uri("ios/PanPeryskop/Assets.xcassets/Holidays/holiday_country_turcja.imageset/holiday_country_turcja.jpg", project_root)
    cy_uri = asset_data_uri("ios/PanPeryskop/Assets.xcassets/Holidays/holiday_country_cypr.imageset/holiday_country_cypr.jpg", project_root)
    hr_uri = asset_data_uri("ios/PanPeryskop/Assets.xcassets/Holidays/holiday_country_chorwacja.imageset/holiday_country_chorwacja.jpg", project_root)

    search_ic = '<span style="width:calc(16*var(--u));height:calc(16*var(--u));display:inline-flex;">' + _svg_icon("search", "") + "</span>"
    sliders_ic = '<span style="width:calc(14*var(--u));height:calc(14*var(--u));display:inline-flex;">' + _svg_icon("sliders", "") + "</span>"
    chev = '<span style="width:calc(11*var(--u));height:calc(11*var(--u));display:inline-flex;">' + _svg_icon("chev", "") + "</span>"

    first_chip = "Polecane" if clean else "Okazje -%"
    filter_bar = (
        '<div class="pp-filter-bar">'
        '<div class="pp-filter-row">'
        f'<div class="pp-circle-btn">{search_ic}</div>'
        f'<div class="pp-white-pill">{sliders_ic} Filtry <span class="pp-inline-badge">2</span></div>'
        f'<div class="pp-white-pill">✈ Warszawa {chev}</div>'
        f'<div class="pp-white-pill">12 cze – 30 lip {chev}</div>'
        "</div>"
        '<div class="pp-filter-row">'
        f'<div class="pp-white-pill compact active-green">{first_chip}</div>'
        '<div class="pp-white-pill compact active-blue">All Inclusive</div>'
        '<div class="pp-white-pill compact">Objazdowe</div>'
        '<div class="pp-white-pill compact">Min. 4★</div>'
        "</div>"
        "</div>"
    )

    countries = [
        ("Grecja", "gr", gr_uri, None if clean else "od 1 890 zł"),
        ("Hiszpania", "es", es_uri, None if clean else "od 2 190 zł"),
        ("Włochy", "it", it_uri, None if clean else "od 1 950 zł"),
    ]
    if is_wide:
        countries.append(("Portugalia", "pt", pt_uri, None if clean else "od 2 290 zł"))

    tiles_cls = "pp-countries-row four" if is_wide else "pp-countries-row"
    tiles_html = "".join(_country_tile(n, f, u, p, tall=is_wide) for n, f, u, p in countries)

    greece_terms = (
        ["14 cze · 7 nocy", "21 cze · 7 nocy", "28 cze · 7 nocy"]
        if clean
        else ["14 cze · 7 nocy · 2 499 zł", "21 cze · 7 nocy · 2 690 zł", "28 cze · 7 nocy · 2 840 zł"]
    )
    card_resort = _holiday_card(
        thumb_uri=gr_uri,
        flag_code="gr",
        location="Grecja · Kreta",
        title="Laguna Beach Resort & Spa",
        stars="★★★★★",
        rating="Wyjątkowy",
        board_meta="✈ WAW · All Inclusive",
        price="2 499 zł",
        highlight=True,
        drop_badge="-24%",
        savings_line="320 zł taniej",
        terms=greece_terms,
        clean=clean,
    )
    card_tour = _holiday_card(
        thumb_uri=it_uri,
        flag_code="it",
        location="Włochy · Wenecja i Rzym",
        title="Magiczne Włochy – Wenecja i Rzym",
        stars="★★★★",
        rating="Świetny",
        board_meta="✈ WAW · 7 nocy · Wg programu",
        price="3 190 zł",
        highlight=False,
        round_trip=True,
        clean=clean,
    )
    card_turkey = _holiday_card(
        thumb_uri=tr_uri,
        flag_code="tr",
        location="Turcja · Riwiera Turecka",
        title="Aegean Sun Club & Aquapark",
        stars="★★★★★",
        rating="Wyjątkowy",
        board_meta="✈ WAW · 7 nocy · All Inclusive",
        price="2 290 zł",
        highlight=False,
        drop_badge="-18%",
        clean=clean,
    )

    if is_wide:
        card_spain = _holiday_card(
            thumb_uri=es_uri,
            flag_code="es",
            location="Hiszpania · Costa del Sol",
            title="Sol Marbella Playa Resort",
            stars="★★★★",
            rating="Świetny",
            board_meta="✈ WAW · 7 nocy · All Inclusive",
            price="2 190 zł",
            highlight=False,
            clean=clean,
        )
        card_cyprus = _holiday_card(
            thumb_uri=cy_uri,
            flag_code="cy",
            location="Cypr · Pafos",
            title="Blue Lagoon Bay Resort",
            stars="★★★★★",
            rating="Wyjątkowy",
            board_meta="✈ WAW · 7 nocy · All Inclusive",
            price="2 350 zł",
            highlight=False,
            drop_badge="-15%",
            clean=clean,
        )
        card_croatia = _holiday_card(
            thumb_uri=hr_uri,
            flag_code="hr",
            location="Chorwacja · Dalmacja",
            title="Słoneczna Dalmacja – Split i Dubrownik",
            stars="★★★★",
            rating="Świetny",
            board_meta="✈ WAW · 7 nocy · Wg programu",
            price="2 790 zł",
            highlight=False,
            round_trip=True,
            clean=clean,
        )
        offers_block = (
            '<div class="pp-two-col">'
            f'<div class="pp-col-stack">{card_resort}{card_spain}{card_cyprus}</div>'
            f'<div class="pp-col-stack">{card_tour}{card_turkey}{card_croatia}</div>'
            "</div>"
        )
    else:
        offers_block = f"{card_resort}{card_tour}{card_turkey}"

    return (
        f"{filter_bar}"
        '<div class="pp-feed">'
        '<div class="pp-section-title">Popularne kierunki</div>'
        f'<div class="{tiles_cls}">{tiles_html}</div>'
        '<div class="pp-section-title">Wybrane oferty</div>'
        f"{offers_block}"
        "</div>"
        f'{_tab_bar("holidays", show_category_pill=False)}'
    )


RENDERERS = {
    1: _render_slide_1,
    2: _render_slide_2,
    3: _render_slide_3,
    4: _render_slide_4,
    5: _render_slide_5,
    6: _render_slide_6,
}


def render_screen(slide_idx: int, mode: str, project_root: str) -> str:
    if slide_idx not in RENDERERS:
        raise ValueError(f"Unsupported slide_idx: {slide_idx}")
    valid_modes = {"iphone", "duo_inner", "duo_outer", "ipad", "header_clean"}
    if mode not in valid_modes:
        raise ValueError(f"Unsupported mode: {mode}")
    mode_class = f"pp-mode-{mode.replace('_', '-')}"
    inner_html = RENDERERS[slide_idx](mode, project_root)
    return f'<div class="pp-screen {mode_class}">{inner_html}</div>'
