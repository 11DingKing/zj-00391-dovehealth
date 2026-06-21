import { Router, Request, Response } from "express";
import { VehicleService } from "../services/vehicleService";
import { VehicleStatus } from "../models/types";

const router = Router();

router.get("/", (req: Request, res: Response) => {
  try {
    const { status, model } = req.query;
    const vehicles = VehicleService.getAll(
      status as VehicleStatus | undefined,
      model as string | undefined,
    );
    res.json({ success: true, data: vehicles });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get("/:id", (req: Request, res: Response) => {
  try {
    const vehicle = VehicleService.getById(req.params.id);
    if (!vehicle) {
      return res
        .status(404)
        .json({ success: false, error: "Vehicle not found" });
    }
    res.json({ success: true, data: vehicle });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.post("/", (req: Request, res: Response) => {
  try {
    const {
      model,
      batch,
      frame_material,
      sensor_devices,
      maintenance_cycle_days,
    } = req.body;
    if (!model || !batch || !frame_material || !sensor_devices) {
      return res.status(400).json({
        success: false,
        error:
          "Missing required fields: model, batch, frame_material, sensor_devices",
      });
    }
    const vehicle = VehicleService.create({
      model,
      batch,
      frame_material,
      sensor_devices,
      maintenance_cycle_days,
    });
    res.status(201).json({ success: true, data: vehicle });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.put("/:id/status", (req: Request, res: Response) => {
  try {
    const { status, rider_id } = req.body;
    if (!status) {
      return res
        .status(400)
        .json({ success: false, error: "Status is required" });
    }
    const vehicle = VehicleService.updateStatus(
      req.params.id,
      status as VehicleStatus,
      rider_id,
    );
    if (!vehicle) {
      return res
        .status(404)
        .json({ success: false, error: "Vehicle not found" });
    }
    res.json({ success: true, data: vehicle });
  } catch (error: any) {
    res.status(400).json({ success: false, error: error.message });
  }
});

router.post("/:id/bind", (req: Request, res: Response) => {
  try {
    const { rider_id } = req.body;
    if (!rider_id) {
      return res
        .status(400)
        .json({ success: false, error: "rider_id is required" });
    }
    const vehicle = VehicleService.bindRider(req.params.id, rider_id);
    if (!vehicle) {
      return res
        .status(404)
        .json({ success: false, error: "Vehicle not found" });
    }
    res.json({ success: true, data: vehicle });
  } catch (error: any) {
    res.status(400).json({ success: false, error: error.message });
  }
});

router.post("/:id/unbind", (req: Request, res: Response) => {
  try {
    const vehicle = VehicleService.unbindRider(req.params.id);
    if (!vehicle) {
      return res
        .status(404)
        .json({ success: false, error: "Vehicle not found" });
    }
    res.json({ success: true, data: vehicle });
  } catch (error: any) {
    res.status(400).json({ success: false, error: error.message });
  }
});

router.post("/:id/maintenance", (req: Request, res: Response) => {
  try {
    const vehicle = VehicleService.sendToMaintenance(req.params.id);
    if (!vehicle) {
      return res
        .status(404)
        .json({ success: false, error: "Vehicle not found" });
    }
    res.json({ success: true, data: vehicle });
  } catch (error: any) {
    res.status(400).json({ success: false, error: error.message });
  }
});

router.post("/:id/return-from-maintenance", (req: Request, res: Response) => {
  try {
    const vehicle = VehicleService.returnFromMaintenance(req.params.id);
    if (!vehicle) {
      return res
        .status(404)
        .json({ success: false, error: "Vehicle not found" });
    }
    res.json({ success: true, data: vehicle });
  } catch (error: any) {
    res.status(400).json({ success: false, error: error.message });
  }
});

router.post("/:id/retire", (req: Request, res: Response) => {
  try {
    const vehicle = VehicleService.retire(req.params.id);
    if (!vehicle) {
      return res
        .status(404)
        .json({ success: false, error: "Vehicle not found" });
    }
    res.json({ success: true, data: vehicle });
  } catch (error: any) {
    res.status(400).json({ success: false, error: error.message });
  }
});

router.get("/rider/:riderId", (req: Request, res: Response) => {
  try {
    const vehicles = VehicleService.getByRider(req.params.riderId);
    res.json({ success: true, data: vehicles });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get("/models/list", (req: Request, res: Response) => {
  try {
    const models = VehicleService.getDistinctModels();
    res.json({ success: true, data: models });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.get("/:id/profile", (req: Request, res: Response) => {
  try {
    const profile = VehicleService.getVehicleProfile(req.params.id);
    if (!profile) {
      return res
        .status(404)
        .json({ success: false, error: "Vehicle not found" });
    }
    res.json({ success: true, data: profile });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

export default router;
