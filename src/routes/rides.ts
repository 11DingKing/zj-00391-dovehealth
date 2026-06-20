import { Router, Request, Response } from "express";
import { RideService } from "../services/rideService";

const router = Router();

router.post("/start", (req: Request, res: Response) => {
  try {
    const { vehicle_id, rider_id, is_night_ride, lights_on } = req.body;
    if (!vehicle_id || !rider_id) {
      return res.status(400).json({
        success: false,
        error: "vehicle_id and rider_id are required",
      });
    }
    const session = RideService.startRide({
      vehicle_id,
      rider_id,
      is_night_ride,
      lights_on,
    });
    res.status(201).json({ success: true, data: session });
  } catch (error: any) {
    res.status(400).json({ success: false, error: error.message });
  }
});

router.post("/:sessionId/data-point", (req: Request, res: Response) => {
  try {
    const dataPoint = RideService.addDataPoint(req.params.sessionId, req.body);
    res.status(201).json({ success: true, data: dataPoint });
  } catch (error: any) {
    res.status(400).json({ success: false, error: error.message });
  }
});

router.post("/:sessionId/end", (req: Request, res: Response) => {
  try {
    const result = RideService.endRide(req.params.sessionId);
    res.json({ success: true, data: result });
  } catch (error: any) {
    res.status(400).json({ success: false, error: error.message });
  }
});

router.get("/session/:id", (req: Request, res: Response) => {
  try {
    const session = RideService.getSessionById(req.params.id);
    if (!session) {
      return res
        .status(404)
        .json({ success: false, error: "Ride session not found" });
    }
    res.json({ success: true, data: session });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get("/session/:id/data-points", (req: Request, res: Response) => {
  try {
    const dataPoints = RideService.getDataPoints(req.params.id);
    res.json({ success: true, data: dataPoints });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get("/session/:id/alerts", (req: Request, res: Response) => {
  try {
    const alerts = RideService.getAlerts(req.params.id);
    res.json({ success: true, data: alerts });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get("/rider/:riderId", (req: Request, res: Response) => {
  try {
    const sessions = RideService.getSessionsByRider(req.params.riderId);
    res.json({ success: true, data: sessions });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get("/vehicle/:vehicleId", (req: Request, res: Response) => {
  try {
    const sessions = RideService.getSessionsByVehicle(req.params.vehicleId);
    res.json({ success: true, data: sessions });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get("/alerts/all", (req: Request, res: Response) => {
  try {
    const { rider_id, vehicle_id } = req.query;
    const alerts = RideService.getAllAlerts(
      rider_id as string | undefined,
      vehicle_id as string | undefined,
    );
    res.json({ success: true, data: alerts });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.put("/alerts/:alertId/acknowledge", (req: Request, res: Response) => {
  try {
    const success = RideService.acknowledgeAlert(req.params.alertId);
    if (!success) {
      return res.status(404).json({ success: false, error: "Alert not found" });
    }
    res.json({ success: true, message: "Alert acknowledged" });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

export default router;
