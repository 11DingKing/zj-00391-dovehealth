# 飞鸽智能公路车健康管理系统 — 数据全链路说明

## 一、系统总览

本系统围绕「一次骑行」展开，数据从传感器采集开始，依次流经 **骑行记录 → 实时风险检测 → 健康档案 → 恢复建议 → 保养调整 → 车型统计**，形成闭环。下文严格按照项目现有代码梳理每一步的调用链、状态影响和分支条件。

---

## 二、数据流向图

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│                              前置条件                                            │
│  Vehicle.status = "for_sale" ──bindRider──▶ Vehicle.status = "bound"            │
│  Vehicle.rider_id 绑定骑手                                                      │
└──────────────────────────────┬──────────────────────────────────────────────────┘
                               │
                               ▼
┌──────────────────────────────────────────────────────────────────────────────────┐
│ ① 开始骑行  RideService.startRide()                                             │
│    校验: vehicle.status === "bound" && vehicle.rider_id === rider_id             │
│    校验: 同一车辆/骑手无 active 会话                                              │
│    写入: ride_sessions (status="active")                                         │
│    分支: is_night_ride && !lights_on ──▶ 即时生成 risk_alert                     │
│                  (night_ride_no_lights / warning)                                │
└──────────────────────────────┬───────────────────────────────────────────────────┘
                               │
                               ▼
┌──────────────────────────────────────────────────────────────────────────────────┐
│ ② 上传数据点  RideService.addDataPoint()                                         │
│    校验: session.status === "active"                                             │
│    写入: ride_data_points                                                        │
│    实时分析 analyzeDataPoint():                                                  │
│      ├─ 心率 > max_heart_rate × 0.9 且连续 ≥5 点 ──▶ risk_alert                 │
│      │     (high_heart_rate / danger, 300s 内不重复)                              │
│      ├─ 踏频 < 50 rpm 且连续 ≥10 点 ──▶ risk_alert                              │
│      │     (low_cadence / warning, 600s 内不重复)                                 │
│      └─ 速度 > 50 km/h ──▶ risk_alert                                           │
│            (speed_exceed / warning, 600s 内不重复)                                │
└──────────────────────────────┬───────────────────────────────────────────────────┘
                               │
                               ▼
┌──────────────────────────────────────────────────────────────────────────────────┐
│ ③ 结束骑行  RideService.endRide()                                                │
│    计算汇总: avg_heart_rate, avg_cadence, avg_speed, total_km, duration          │
│    写入: ride_sessions (status="completed")                                      │
│    │                                                                             │
│    ├─ 有效性校验: total_km ≥ 1.0 && duration ≥ 60s                               │
│    │   └─ 无效骑行 → 不触发后续链路                                               │
│    │                                                                             │
│    ├─ 有效骑行 ▶ VehicleService.addKm()  累加车辆里程                             │
│    │                                                                             │
│    ├─ 有效骑行 ▶ HealthRecordService.createFromRide()  生成健康档案 ──▶ ④        │
│    │                                                                             │
│    └─ 有效骑行 ▶ RecoveryService.generateRecoverySuggestion()  ──▶ ⑤            │
└──────────────────────────────┬───────────────────────────────────────────────────┘
                               │
                    ┌──────────┴──────────┐
                    ▼                     ▼
┌─────────────────────────────┐ ┌──────────────────────────────────────────────────┐
│ ④ 生成健康档案               │ │ ⑤ 生成恢复建议                                    │
│ HealthRecordService          │ │ RecoveryService                                   │
│   .createFromRide()          │ │   .generateRecoverySuggestion()                   │
│                              │ │                                                    │
│ 数据源:                      │ │ 数据源 (回看 14 天, 最多 5 次有效骑行):             │
│   ride_sessions (完成)       │ │   ride_sessions + risk_alerts                     │
│   ride_data_points (全量)    │ │                                                    │
│   riders (年龄/性别/心率)     │ │ 计算四维评分:                                      │
│                              │ │   heart_rate_score  (权重 0.35)                    │
│ 输出字段:                    │ │   cadence_score     (权重 0.20)                    │
│   avg/max/min_heart_rate     │ │   night_ride_score  (权重 0.20)                    │
│   avg_cadence / avg_speed    │ │   route_intensity   (权重 0.25)                    │
│   calories_burned            │ │   ──▶ overall_score ──▶ recovery_level             │
│   heart_rate_zones (5区)     │ │                                                    │
│   summary (文字)             │ │ recovery_level 映射:                               │
│                              │ │   ≥85 excellent  ──▶ normal_riding                 │
│ 关键依赖:                    │ │   ≥70 good       ──▶ normal_riding / reduced       │
│   rider.max_heart_rate       │ │   ≥55 fair       ──▶ active_recovery               │
│   rider.resting_heart_rate   │ │   ≥40 poor       ──▶ complete_rest                 │
│   rider.age / rider.gender   │ │   <40 critical   ──▶ medical_consult               │
│                              │ │                                                    │
│ 产出表: health_records       │ │ 产出表: ride_recovery_suggestions                 │
└─────────────────────────────┘ │                                                    │
                                 │ 副作用:                                            │
                                 │   ├─ needs_vehicle_inspection=1                    │
                                 │   │   ──▶ risk_alert (fatigue_ride / warning)       │
                                 │   │                                                │
                                 │   └─ maintenance_adjustment_days > 0               │
                                 │       ──▶ adjustMaintenanceSchedule()               │
                                 │       ──▶ 提前 vehicle.next_maintenance_date        │
                                 │       ──▶ resolveAlerts() 重置保养提醒              │
                                 └──────────────────────────────┬─────────────────────┘
                                                                │
                                                                ▼
┌──────────────────────────────────────────────────────────────────────────────────┐
│ ⑥ 保养提醒  MaintenanceService.checkAndCreateAlerts()                           │
│                                                                                  │
│   遍历所有非 retired/maintenance 车辆，计算 next_maintenance_date 与今天的差值:    │
│                                                                                  │
│   触发逻辑 (优先级从高到低):                                                      │
│   ┌─────────────────────────────────────────────────────────────────────────┐    │
│   │ high_risk:  RecoveryService.getVehicleRiskStats() 返回                  │    │
│   │            needs_early_maintenance=1 && high_risk_rate≥40               │    │
│   │            ──▶ 生成高风险提前保养提醒                                      │    │
│   ├─────────────────────────────────────────────────────────────────────────┤    │
│   │ overdue:   daysDiff < 0  (逾期)  或  daysDiff === 0 (今天到期)           │    │
│   ├─────────────────────────────────────────────────────────────────────────┤    │
│   │ upcoming_urgent: daysDiff 1~3 天                                         │    │
│   ├─────────────────────────────────────────────────────────────────────────┤    │
│   │ upcoming:       daysDiff 4~7 天                                          │    │
│   ├─────────────────────────────────────────────────────────────────────────┤    │
│   │ upcoming_early: daysDiff 8~14 天                                         │    │
│   └─────────────────────────────────────────────────────────────────────────┘    │
│                                                                                  │
│   已有未解决提醒时: 只在 alert_type 变化时才重建 (先 resolve 旧的再建新的)         │
│   无需提醒时: 清除已有未解决提醒                                                   │
│                                                                                  │
│   产出表: maintenance_alerts                                                      │
│                                                                                  │
│   保养完成 MaintenanceService.createRecord():                                    │
│     ──▶ maintenance_records 新增记录                                              │
│     ──▶ vehicles.last_maintenance_date / next_maintenance_date 更新               │
│     ──▶ resolveAlerts() 清除该车辆所有未解决提醒                                  │
└──────────────────────────────────────────────────────────────────────────────────┘
                               │
                               ▼
┌──────────────────────────────────────────────────────────────────────────────────┐
│ ⑦ 车型统计  StatsService                                                         │
│                                                                                  │
│   getOverallStats():  系统总览                                                    │
│     ├─ 全局: total_vehicles, total_riders, total_rides, total_km, total_alerts   │
│     ├─ 车辆按状态分布: vehicles_by_status                                         │
│     └─ 各车型统计 (见下方)                                                        │
│                                                                                  │
│   getModelStats() / getModelStatsByName():  按车型聚合                            │
│     数据源: 该车型所有非退役车辆的 有效骑行 + risk_alerts                          │
│     ┌──────────────────────────────────────────────────────────────────────┐     │
│     │ 基础指标: total_vehicles, active_riders, total_rides, total_km       │     │
│     │ 均值指标: avg_ride_distance, avg_heart_rate, avg_cadence, avg_speed  │     │
│     │ 安全指标: total_alerts, alert_hit_rate, night_rides,                │     │
│     │          night_rides_no_lights, fatigue_rides_count                 │     │
│     │ 风险指标: high_risk_rides, high_risk_rate                            │     │
│     │          (来源: RecoveryService.getVehicleRiskStats)                 │     │
│     │ 保养指标: vehicles_needing_early_maintenance                         │     │
│     │          avg_maintenance_adjustment_days                              │     │
│     └──────────────────────────────────────────────────────────────────────┘     │
│                                                                                  │
│   getRiderStats():  骑手维度统计                                                  │
│     基础/均值/安全指标，不含风险和保养维度                                          │
│                                                                                  │
│   关键: 所有统计只取 有效骑行 (total_km ≥ 1.0 && status = "completed")            │
└──────────────────────────────────────────────────────────────────────────────────┘
```

---

## 三、一次骑行的完整生命周期

### 3.1 前置：车辆与骑手绑定

| 步骤 | 代码入口 | 说明 |
|------|---------|------|
| 创建车辆 | [VehicleService.create()](file:///Users/huangding/Documents/SOLOCODE%203/0619/mbp/zj-00391-dovehealth-5/src/services/vehicleService.ts#L52-L82) | status = `for_sale`，自动计算 `next_maintenance_date` |
| 创建骑手 | [RiderService.create()](file:///Users/huangding/Documents/SOLOCODE%203/0619/mbp/zj-00391-dovehealth-5/src/services/riderService.ts#L36-L64) | 自动计算 `max_heart_rate = 220 - age`，`resting_heart_rate = 70` |
| 绑定 | [VehicleService.bindRider()](file:///Users/huangding/Documents/SOLOCODE%203/0619/mbp/zj-00391-dovehealth-5/src/services/vehicleService.ts#L117-L136) | status 从 `for_sale` → `bound`，写入 `rider_id` |

**车辆状态机**:

```
for_sale ──bindRider──▶ bound ──sendToMaintenance──▶ maintenance
    ▲                   │  │                            │
    │                   │  └──retire──▶ retired          │
    │                   │                                │
    └──unbindRider──────┘◀──returnFromMaintenance───────┘
                                              │
                              (无 pending_rider_id 时回 for_sale)
```

> 只有 `bound` 状态的车辆才能开始骑行。

### 3.2 骑行中：开始 → 数据采集 → 实时风险检测

**开始骑行** — [RideService.startRide()](file:///Users/huangding/Documents/SOLOCODE%203/0619/mbp/zj-00391-dovehealth-5/src/services/rideService.ts#L40-L101)

前置校验:
- 车辆存在且 status = `bound`
- 车辆的 rider_id 与请求骑手一致
- 该车辆和骑手均无 active 会话

即时检测:
- `is_night_ride && !lights_on` → 立刻生成 `night_ride_no_lights` 告警

**上传数据点** — [RideService.addDataPoint()](file:///Users/huangding/Documents/SOLOCODE%203/0619/mbp/zj-00391-dovehealth-5/src/services/rideService.ts#L103-L136)

每次上传都会调用 [analyzeDataPoint()](file:///Users/huangding/Documents/SOLOCODE%203/0619/mbp/zj-00391-dovehealth-5/src/services/rideService.ts#L138-L208) 进行实时分析:

| 触发条件 | 告警类型 | 严重度 | 去重窗口 |
|---------|---------|--------|---------|
| 心率 > max_heart_rate × 0.9 且最近 20 个数据点中连续 ≥5 个超标 | `high_heart_rate` | `danger` | 300 秒 |
| 踏频 < 50 rpm 且最近 20 个数据点中连续 ≥10 个偏低 | `low_cadence` | `warning` | 600 秒 |
| 速度 > 50 km/h | `speed_exceed` | `warning` | 600 秒 |

> 去重机制：在指定秒数内，同一 session 同一 alert_type 不会再生成。

### 3.3 骑行结束：汇总 → 健康档案 → 恢复建议

**结束骑行** — [RideService.endRide()](file:///Users/huangding/Documents/SOLOCODE%203/0619/mbp/zj-00391-dovehealth-5/src/services/rideService.ts#L321-L427)

1. 计算汇总值 (avg_heart_rate / avg_cadence / avg_speed / total_km)
2. 更新 ride_sessions.status = `completed`
3. **有效性校验** — [isValidRide()](file:///Users/huangding/Documents/SOLOCODE%203/0619/mbp/zj-00391-dovehealth-5/src/services/rideService.ts#L17-L21): `total_km ≥ 1.0 && duration ≥ 60s`
4. 仅有效骑行才触发后续:
   - `VehicleService.addKm()` — 累加车辆总里程
   - `HealthRecordService.createFromRide()` — 生成健康档案
   - `RecoveryService.generateRecoverySuggestion()` — 生成恢复建议

### 3.4 健康档案生成

[HealthRecordService.createFromRide()](file:///Users/huangding/Documents/SOLOCODE%203/0619/mbp/zj-00391-dovehealth-5/src/services/healthRecordService.ts#L7-L133)

从 ride_data_points 重新计算:

| 字段 | 计算方式 |
|------|---------|
| avg_heart_rate | 所有数据点心率均值 |
| max_heart_rate | 所有数据点心率最大值 |
| min_heart_rate | 所有数据点心率最小值 |
| avg_cadence | 所有数据点踏频均值 |
| avg_speed | 所有数据点速度均值 |
| calories_burned | 基于年龄、心率、时长、性别的卡路里公式 (分男女) |
| heart_rate_zones | 按 Karvonen 心率储备法分 5 区，统计每区占比 |
| summary | 自动文字摘要 |

> **关键依赖**: 心率分区和卡路里计算依赖 `rider.max_heart_rate`、`rider.resting_heart_rate`、`rider.age`、`rider.gender`。

### 3.5 恢复建议生成

[RecoveryService.generateRecoverySuggestion()](file:///Users/huangding/Documents/SOLOCODE%203/0619/mbp/zj-00391-dovehealth-5/src/services/recoveryService.ts#L27-L145)

数据范围: 近 14 天、最多 5 次有效骑行。

**四维评分体系**:

| 维度 | 权重 | 核心逻辑 | 惩罚项 |
|------|------|---------|--------|
| heart_rate_score | 0.35 | 平均心率 / 最大心率比值打分 | 高心率告警数 × 5 (上限 30) |
| cadence_score | 0.20 | 踏频偏离 80-95rpm 理想区间打分 | 低踏频告警数 × 8 (上限 25) |
| night_ride_score | 0.20 | 夜骑比例 + 未开灯比例综合扣分 | 夜骑未开灯告警数 × 10 |
| route_intensity_score | 0.25 | 距离 × 0.6 + 速度 × 0.4 综合打分 | 骑行频次过高扣分 |

**恢复等级与建议**:

| overall_score | recovery_level | next_ride_suggestion |
|--------------|---------------|---------------------|
| ≥ 85 | excellent | normal_riding |
| ≥ 70 | good | normal_riding (或 reduced_intensity) |
| ≥ 55 | fair | active_recovery |
| ≥ 40 | poor | complete_rest |
| < 40 | critical | medical_consult |

**两个关键副作用**:

1. **车辆检查告警** — [checkVehicleInspectionNeed()](file:///Users/huangding/Documents/SOLOCODE%203/0619/mbp/zj-00391-dovehealth-5/src/services/recoveryService.ts#L451-L495)
   - 触发条件: 高风险骑行比例 ≥ 60%，或高风险 ≥ 3 次，或多次超速/夜骑未开灯/高速/长距离
   - 产出: `risk_alert` (alert_type = `fatigue_ride`, severity = `warning`)

2. **保养周期调整** — [calculateMaintenanceAdjustment()](file:///Users/huangding/Documents/SOLOCODE%203/0619/mbp/zj-00391-dovehealth-5/src/services/recoveryService.ts#L497-L516)
   - 高风险占比 ≥ 60% → 提前 30% 周期天数
   - 高风险占比 ≥ 40% → 提前 20% 周期天数
   - 高风险占比 ≥ 20% → 提前 10% 周期天数
   - 上限 30 天
   - 效果: 直接修改 `vehicle.next_maintenance_date`，将日期提前

### 3.6 保养提醒

[MaintenanceService.checkAndCreateAlerts()](file:///Users/huangding/Documents/SOLOCODE%203/0619/mbp/zj-00391-dovehealth-5/src/services/maintenanceService.ts#L99-L209)

遍历所有非 retired / 非 maintenance 车辆，按优先级判断:

1. **高风险提前保养** (最高优先级): 依赖 `RecoveryService.getVehicleRiskStats()`，当 `needs_early_maintenance=1 && high_risk_rate≥40` 时触发 `high_risk` 类型提醒
2. **逾期/到期**: `daysDiff ≤ 0` → `overdue`
3. **紧急即将到期**: `daysDiff 1~3` → `upcoming_urgent`
4. **即将到期**: `daysDiff 4~7` → `upcoming`
5. **早期提醒**: `daysDiff 8~14` → `upcoming_early`

> 同一车辆同一时刻只保留一条未解决提醒；alert_type 变化时先 resolve 旧的再建新的。

### 3.7 车型统计

[StatsService](file:///Users/huangding/Documents/SOLOCODE%203/0619/mbp/zj-00391-dovehealth-5/src/services/statsService.ts) 提供三个维度:

| 接口 | 维度 | 涵盖指标 |
|------|------|---------|
| `getOverallStats()` | 系统全局 | 车辆/骑手/骑行/告警总量 + 各车型汇总 + 高风险总览 |
| `getModelStats()` / `getModelStatsByName()` | 车型 | 含风险指标和保养调整天数 |
| `getRiderStats()` | 骑手 | 不含风险和保养维度 |

**车型统计中的风险指标来源**: 遍历该车型下每辆非退役车辆，调用 `RecoveryService.getVehicleRiskStats()` 汇总。这意味着车型统计中的 `high_risk_rides`、`high_risk_rate`、`vehicles_needing_early_maintenance`、`avg_maintenance_adjustment_days` 实际上是恢复建议模块的计算结果。

---

## 四、状态字段对下游的影响

### 4.1 Vehicle.status

| status | 可否开始骑行 | 是否参与保养检查 | 是否参与统计 | 是否参与恢复建议 |
|--------|------------|----------------|-------------|----------------|
| `for_sale` | ✗ | ✓ | ✓ (总量计入) | ✗ |
| `bound` | ✓ | ✓ | ✓ | ✓ |
| `maintenance` | ✗ | ✗ (跳过) | ✓ (总量计入) | ✗ |
| `retired` | ✗ | ✗ (跳过) | ✗ (统计排除) | ✗ |

### 4.2 RideSession.status

| status | 含义 | 是否生成健康档案 | 是否计入统计 |
|--------|------|----------------|-------------|
| `active` | 骑行中 | ✗ | ✗ |
| `completed` | 已结束 | 视有效性 | 视有效性 |

### 4.3 有效骑行门槛

[isValidRide()](file:///Users/huangding/Documents/SOLOCODE%203/0619/mbp/zj-00391-dovehealth-5/src/services/rideService.ts#L17-L21): `total_km ≥ 1.0` 且 `duration_seconds ≥ 60`。

无效骑行的后果:
- 不累加车辆里程
- 不生成健康档案
- 不触发恢复建议
- 不计入任何统计

### 4.4 RiskAlert.acknowledged

`0` = 未确认，`1` = 已确认。目前仅做标记，不影响任何自动计算逻辑。

### 4.5 MaintenanceAlert.resolved

`0` = 未解决，`1` = 已解决。同一车辆同时只保留一条 `resolved=0` 的提醒；保养完成或提醒类型变化时会 resolve 旧的。

---

## 五、核心 Service 依赖关系

```
RideService
  ├─ 依赖 VehicleService (校验车辆状态、累加里程)
  ├─ 依赖 RiderService (获取骑手心率阈值)
  ├─ 依赖 HealthRecordService (endRide 时生成健康档案)
  └─ 依赖 RecoveryService (endRide 时生成恢复建议)

HealthRecordService
  └─ 依赖 RiderService (获取年龄/性别/心率参数用于卡路里和心率分区)

RecoveryService
  ├─ 依赖 RideService (获取最近骑行记录、风险告警)
  ├─ 依赖 RiderService (获取骑手信息)
  ├─ 依赖 VehicleService (获取车辆保养周期)
  └─ 依赖 MaintenanceService (调整保养日程时 resolveAlerts)

MaintenanceService
  ├─ 依赖 VehicleService (获取车辆列表和信息)
  └─ 依赖 RecoveryService (获取车辆风险统计用于高风险提前保养判断)

StatsService
  ├─ 依赖 VehicleService (获取车型列表)
  ├─ 依赖 RideService (获取有效骑行)
  └─ 依赖 RecoveryService (获取车辆风险统计)

VehicleService.getVehicleProfile()
  ├─ 依赖 RideService (骑行统计)
  ├─ 依赖 RecoveryService (风险统计)
  ├─ 依赖 MaintenanceService (保养记录和提醒)
  └─ 依赖 HealthRecordService (最近健康档案)
```

> 注意: `MaintenanceService` 与 `RecoveryService` 存在双向依赖——RecoveryService 调用 MaintenanceService.resolveAlerts()，MaintenanceService 调用 RecoveryService.getVehicleRiskStats()。当前不会造成循环调用，因为 getVehicleRiskStats() 不再触发保养操作。

---

## 六、关键代码文件索引

| 领域 | 文件 | 核心方法 |
|------|------|---------|
| 类型定义 | [types.ts](file:///Users/huangding/Documents/SOLOCODE%203/0619/mbp/zj-00391-dovehealth-5/src/models/types.ts) | 全部接口和类型 |
| 数据库初始化 | [db/index.ts](file:///Users/huangding/Documents/SOLOCODE%203/0619/mbp/zj-00391-dovehealth-5/src/db/index.ts) | initDb(), 建表和索引 |
| 车辆管理 | [vehicleService.ts](file:///Users/huangding/Documents/SOLOCODE%203/0619/mbp/zj-00391-dovehealth-5/src/services/vehicleService.ts) | create/bind/sendToMaintenance/returnFromMaintenance/retire/addKm/getVehicleProfile |
| 骑手管理 | [riderService.ts](file:///Users/huangding/Documents/SOLOCODE%203/0619/mbp/zj-00391-dovehealth-5/src/services/riderService.ts) | create/getById/update |
| 骑行服务 | [rideService.ts](file:///Users/huangding/Documents/SOLOCODE%203/0619/mbp/zj-00391-dovehealth-5/src/services/rideService.ts) | startRide/addDataPoint/endRide/analyzeDataPoint/createAlert |
| 健康档案 | [healthRecordService.ts](file:///Users/huangding/Documents/SOLOCODE%203/0619/mbp/zj-00391-dovehealth-5/src/services/healthRecordService.ts) | createFromRide (含卡路里/心率分区计算) |
| 恢复建议 | [recoveryService.ts](file:///Users/huangding/Documents/SOLOCODE%203/0619/mbp/zj-00391-dovehealth-5/src/services/recoveryService.ts) | generateRecoverySuggestion/getVehicleRiskStats/generateForAllVehicles |
| 保养管理 | [maintenanceService.ts](file:///Users/huangding/Documents/SOLOCODE%203/0619/mbp/zj-00391-dovehealth-5/src/services/maintenanceService.ts) | createRecord/checkAndCreateAlerts/resolveAlerts |
| 统计服务 | [statsService.ts](file:///Users/huangding/Documents/SOLOCODE%203/0619/mbp/zj-00391-dovehealth-5/src/services/statsService.ts) | getOverallStats/getModelStats/getRiderStats |

---

## 七、数据表关系

```
riders ─────────┐
                │
                ▼
vehicles ──▶ ride_sessions ──▶ ride_data_points
   │              │
   │              ├──────────▶ risk_alerts
   │              │
   │              └──────────▶ health_records
   │
   ├──────────▶ maintenance_records
   │
   ├──────────▶ maintenance_alerts
   │
   └──────────▶ ride_recovery_suggestions
```

- `ride_sessions.vehicle_id` → `vehicles.id`
- `ride_sessions.rider_id` → `riders.id`
- `ride_data_points.session_id` → `ride_sessions.id` (CASCADE DELETE)
- `risk_alerts.ride_session_id` → `ride_sessions.id`
- `risk_alerts.rider_id` → `riders.id`
- `risk_alerts.vehicle_id` → `vehicles.id`
- `health_records.ride_session_id` → `ride_sessions.id` (UNIQUE)
- `health_records.rider_id` → `riders.id`
- `health_records.vehicle_id` → `vehicles.id`
- `maintenance_records.vehicle_id` → `vehicles.id`
- `maintenance_alerts.vehicle_id` → `vehicles.id`
- `ride_recovery_suggestions.latest_ride_session_id` → `ride_sessions.id`
