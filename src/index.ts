import express from "express";
import { initDb } from "./db";
import vehicleRoutes from "./routes/vehicles";
import riderRoutes from "./routes/riders";
import rideRoutes from "./routes/rides";
import healthRoutes from "./routes/health";
import maintenanceRoutes from "./routes/maintenance";
import statsRoutes from "./routes/stats";
import recoveryRoutes from "./routes/recovery";

const app = express();
const PORT = process.env.PORT ? parseInt(process.env.PORT) : 3000;

initDb();

app.use(express.json());

app.get("/", (req, res) => {
  res.json({
    success: true,
    message: "飞鸽智能公路车健康管理系统 API",
    version: "1.0.0",
    endpoints: {
      vehicles: "/api/vehicles",
      riders: "/api/riders",
      rides: "/api/rides",
      health: "/api/health",
      maintenance: "/api/maintenance",
      stats: "/api/stats",
      recovery: "/api/recovery",
    },
  });
});

app.use("/api/vehicles", vehicleRoutes);
app.use("/api/riders", riderRoutes);
app.use("/api/rides", rideRoutes);
app.use("/api/health", healthRoutes);
app.use("/api/maintenance", maintenanceRoutes);
app.use("/api/stats", statsRoutes);
app.use("/api/recovery", recoveryRoutes);

app.use(
  (
    err: Error,
    req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
  ) => {
    console.error(err.stack);
    res.status(500).json({
      success: false,
      error: err.message || "Internal Server Error",
    });
  },
);

app.listen(PORT, () => {
  console.log(`\n🚀 飞鸽智能公路车健康管理系统已启动`);
  console.log(`📍 服务地址: http://localhost:${PORT}`);
  console.log(`\n📋 API 文档:`);
  console.log(`  GET  /api/vehicles              - 获取车辆列表`);
  console.log(`  GET  /api/vehicles/:id          - 获取车辆详情`);
  console.log(`  POST /api/vehicles              - 创建车辆`);
  console.log(`  POST /api/vehicles/:id/bind     - 绑定骑手`);
  console.log(`  POST /api/vehicles/:id/unbind   - 解绑骑手`);
  console.log(`  POST /api/vehicles/:id/maintenance - 送修`);
  console.log(`  POST /api/vehicles/:id/return-from-maintenance - 保养完成`);
  console.log(`  POST /api/vehicles/:id/retire   - 退役车辆`);
  console.log();
  console.log(`  GET  /api/riders                - 获取骑手列表`);
  console.log(`  GET  /api/riders/:id            - 获取骑手详情`);
  console.log(`  POST /api/riders                - 创建骑手`);
  console.log();
  console.log(`  POST /api/rides/start           - 开始骑行`);
  console.log(`  POST /api/rides/:sessionId/data-point - 上传骑行数据`);
  console.log(`  POST /api/rides/:sessionId/end  - 结束骑行并生成健康记录`);
  console.log(`  GET  /api/rides/session/:id     - 获取骑行会话`);
  console.log(`  GET  /api/rides/alerts/all      - 获取所有风险提醒`);
  console.log();
  console.log(`  GET  /api/health                - 获取健康记录`);
  console.log(`  GET  /api/health/rider/:riderId - 获取骑手健康记录`);
  console.log();
  console.log(`  GET  /api/maintenance/alerts    - 获取保养提醒`);
  console.log(`  GET  /api/maintenance/vehicles/overdue - 获取逾期车辆`);
  console.log(`  GET  /api/maintenance/vehicles/upcoming - 获取待保养车辆`);
  console.log();
  console.log(`  GET  /api/stats/overall         - 总览统计`);
  console.log(`  GET  /api/stats/models          - 按车型统计`);
  console.log(`  GET  /api/stats/models/:model   - 单车型统计`);
  console.log(`  GET  /api/stats/rider/:riderId  - 骑手统计`);
  console.log();
  console.log(`  POST /api/recovery/generate     - 生成骑行恢复建议`);
  console.log(`  GET  /api/recovery/:id          - 获取恢复建议详情`);
  console.log(
    `  GET  /api/recovery/rider/:riderId/latest - 获取骑手最新恢复建议`,
  );
  console.log(`  GET  /api/recovery/rider/:riderId - 获取骑手历史恢复建议`);
  console.log(
    `  GET  /api/recovery/vehicle/:vehicleId/latest - 获取车辆最新恢复建议`,
  );
  console.log();
  console.log(`  GET  /api/maintenance/risk-stats - 获取所有车辆风险统计`);
  console.log(
    `  GET  /api/maintenance/risk-stats/vehicle/:vehicleId - 单车风险统计`,
  );
  console.log(
    `  GET  /api/maintenance/vehicles/needs-early-maintenance - 需提前保养车辆`,
  );
  console.log();
});

export default app;
