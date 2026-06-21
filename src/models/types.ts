export type VehicleStatus = "for_sale" | "bound" | "maintenance" | "retired";

export type FrameMaterial = "carbon" | "aluminum" | "steel" | "titanium";

export interface Vehicle {
  id: string;
  model: string;
  batch: string;
  frame_material: FrameMaterial;
  sensor_devices: string;
  maintenance_cycle_days: number;
  status: VehicleStatus;
  rider_id: string | null;
  pending_rider_id: string | null;
  last_maintenance_date: string | null;
  next_maintenance_date: string | null;
  total_km: number;
  created_at: string;
  updated_at: string;
}

export interface Rider {
  id: string;
  name: string;
  phone: string | null;
  age: number | null;
  gender: string | null;
  max_heart_rate: number;
  resting_heart_rate: number;
  created_at: string;
}

export interface RideSession {
  id: string;
  vehicle_id: string;
  rider_id: string;
  start_time: string;
  end_time: string | null;
  total_km: number;
  avg_speed: number;
  avg_heart_rate: number;
  avg_cadence: number;
  is_night_ride: number;
  lights_on: number;
  status: "active" | "completed";
}

export interface RideDataPoint {
  id: string;
  session_id: string;
  timestamp: string;
  heart_rate: number | null;
  cadence: number | null;
  speed: number | null;
  latitude: number | null;
  longitude: number | null;
  altitude: number | null;
}

export interface HealthRecord {
  id: string;
  ride_session_id: string;
  rider_id: string;
  vehicle_id: string;
  ride_date: string;
  duration_seconds: number;
  total_km: number;
  avg_heart_rate: number | null;
  max_heart_rate: number | null;
  min_heart_rate: number | null;
  avg_cadence: number | null;
  avg_speed: number | null;
  calories_burned: number | null;
  heart_rate_zones: string | null;
  summary: string | null;
  created_at: string;
}

export type AlertType =
  | "high_heart_rate"
  | "low_cadence"
  | "night_ride_no_lights"
  | "speed_exceed"
  | "fatigue_ride";

export type AlertSeverity = "info" | "warning" | "danger";

export interface RiskAlert {
  id: string;
  ride_session_id: string;
  rider_id: string;
  vehicle_id: string;
  alert_type: AlertType;
  severity: AlertSeverity;
  description: string;
  triggered_at: string;
  acknowledged: number;
}

export interface MaintenanceRecord {
  id: string;
  vehicle_id: string;
  type: string;
  description: string | null;
  performed_at: string;
  next_due_date: string | null;
  km_at_maintenance: number | null;
  performed_by: string | null;
}

export interface MaintenanceAlert {
  id: string;
  vehicle_id: string;
  alert_type: string;
  message: string;
  due_date: string | null;
  days_overdue: number | null;
  triggered_at: string;
  resolved: number;
}
