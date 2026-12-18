import type { IndustryType } from "@/types/domain";

export interface SkuTemplatePreset {
  sku_code: string;
  name: string;
  category: string;
  unit: string;
  case_weight_kg: number;
  description: string;
}

export interface CityGeoPreset {
  city: string;
  state: string;
  country: string;
  lat: number;
  lng: number;
  suggestedCode: string;
}

export const INDUSTRIES: IndustryType[] = [
  "E-commerce",
  "Retail Distribution",
  "Manufacturing",
  "Logistics",
  "Paper Distribution",
  "Wholesale",
  "FMCG",
  "Other",
];

export const INDUSTRY_SKU_TEMPLATES: Record<IndustryType, SkuTemplatePreset[]> = {
  "Paper Distribution": [
    { sku_code: "COPY-20LB", name: "20lb Standard Copy Paper", category: "Copy Paper", unit: "Case", case_weight_kg: 9.2, description: "Multi-purpose 8.5x11 high-bright office paper" },
    { sku_code: "A4-75GSM", name: "A4 Office Paper 75 GSM", category: "A4 Paper", unit: "Ream Box", case_weight_kg: 11.5, description: "High-speed copier and laser printer stock" },
    { sku_code: "A3-90GSM", name: "A3 Printing Paper 90 GSM", category: "A3 Paper", unit: "Carton", case_weight_kg: 14.0, description: "Architectural and wide-format print sheet" },
    { sku_code: "CARDSTOCK-80LB", name: "Heavy Cardstock 80lb", category: "Printing Paper", unit: "Case", case_weight_kg: 12.5, description: "Coated cover and packaging stock" },
  ],
  "E-commerce": [
    { sku_code: "ELEC-AUD-01", name: "Wireless Audio Devices", category: "Electronics", unit: "Box", case_weight_kg: 6.4, description: "Consumer electronics retail pack" },
    { sku_code: "APP-BASIC-M", name: "Essential Cotton Apparel", category: "Clothing", unit: "Carton", case_weight_kg: 8.0, description: "Pre-sorted retail garment bundles" },
    { sku_code: "ACC-MOB-02", name: "Mobile Accessories Kit", category: "Accessories", unit: "Case", case_weight_kg: 4.5, description: "Chargers, cables, and protective cases" },
    { sku_code: "HOME-ORG-04", name: "Home Storage Organizers", category: "Home Products", unit: "Pack", case_weight_kg: 10.2, description: "Modular kitchen and living room organizers" },
  ],
  FMCG: [
    { sku_code: "FOOD-GRN-01", name: "Packaged Dry Staples", category: "Food Products", unit: "Carton", case_weight_kg: 18.0, description: "Shelf-stable sealed food staples" },
    { sku_code: "BEV-RTS-24", name: "Ready-to-Serve Beverages", category: "Beverages", unit: "Crate", case_weight_kg: 15.5, description: "24-pack ambient beverage cartons" },
    { sku_code: "HH-CLN-12", name: "Household Cleaning Liquids", category: "Household Products", unit: "Case", case_weight_kg: 13.0, description: "12-bottle surface & laundry pack" },
    { sku_code: "PC-CARE-20", name: "Personal Care Essentials", category: "Personal Care", unit: "Box", case_weight_kg: 7.5, description: "Multi-unit hygiene & skin care stock" },
  ],
  "Retail Distribution": [
    { sku_code: "RET-DISP-01", name: "Seasonal Display Assortment", category: "Retail Merch", unit: "Pallet", case_weight_kg: 22.0, description: "Ready-for-aisle mixed merchandise pack" },
    { sku_code: "RET-PKG-02", name: "Point-of-Sale Packaging", category: "Packaging", unit: "Carton", case_weight_kg: 9.0, description: "Branded retail carry bags and wraps" },
    { sku_code: "RET-APP-03", name: "Core Retail Footwear", category: "Apparel & Footwear", unit: "Case", case_weight_kg: 14.2, description: "Size-run boxed footwear lots" },
  ],
  Manufacturing: [
    { sku_code: "MFG-COMP-A", name: "Precision Fastener Assembly", category: "Components", unit: "Crate", case_weight_kg: 24.5, description: "CNC machined industrial hardware kits" },
    { sku_code: "MFG-RAW-B", name: "Polymer Resin Pellets", category: "Raw Material", unit: "Sack", case_weight_kg: 25.0, description: "Injection molding virgin grade material" },
    { sku_code: "MFG-SUB-C", name: "Electrical Control Module", category: "Sub-Assemblies", unit: "Case", case_weight_kg: 11.8, description: "Tested PCB & enclosure sub-units" },
  ],
  Logistics: [
    { sku_code: "LOG-PLT-STD", name: "Standard Euro Pallet Parcel", category: "Freight Unit", unit: "Pallet", case_weight_kg: 30.0, description: "Consolidated regional linehaul freight" },
    { sku_code: "LOG-COLD-02", name: "Insulated Cold-Pack Box", category: "Cold Chain", unit: "Box", case_weight_kg: 16.0, description: "Temperature-buffered parcel unit" },
    { sku_code: "LOG-EXP-03", name: "Priority Courier Tote", category: "Express Parcel", unit: "Tote", case_weight_kg: 12.0, description: "Tamper-sealed next-day sortation tote" },
  ],
  Wholesale: [
    { sku_code: "WHL-BULK-01", name: "Bulk Trade Carton", category: "Bulk Goods", unit: "Master Case", case_weight_kg: 20.0, description: "Wholesale distributor master pack" },
    { sku_code: "WHL-BEV-02", name: "Wholesale Beverage Pallet", category: "Beverages", unit: "Tray", case_weight_kg: 18.5, description: "High-volume B2B beverage supply" },
  ],
  Other: [
    { sku_code: "GEN-SKU-001", name: "Primary Stock Unit", category: "General", unit: "Unit", case_weight_kg: 10.0, description: "Default inventory tracking item" },
    { sku_code: "GEN-SKU-002", name: "Secondary Supply Pack", category: "General", unit: "Case", case_weight_kg: 12.0, description: "Standard warehouse pack" },
  ],
};

export const CITY_GEO_PRESETS: CityGeoPreset[] = [
  { city: "Bengaluru", state: "Karnataka", country: "India", lat: 13.0285, lng: 77.5197, suggestedCode: "BLR" },
  { city: "Chennai", state: "Tamil Nadu", country: "India", lat: 13.0827, lng: 80.2707, suggestedCode: "MAA" },
  { city: "Mumbai", state: "Maharashtra", country: "India", lat: 19.076, lng: 72.8777, suggestedCode: "BOM" },
  { city: "Pune", state: "Maharashtra", country: "India", lat: 18.5204, lng: 73.8567, suggestedCode: "PNQ" },
  { city: "Hyderabad", state: "Telangana", country: "India", lat: 17.385, lng: 78.4867, suggestedCode: "HYD" },
  { city: "Mysuru", state: "Karnataka", country: "India", lat: 12.2958, lng: 76.6394, suggestedCode: "MYS" },
  { city: "Delhi NCR", state: "Delhi", country: "India", lat: 28.6139, lng: 77.209, suggestedCode: "DEL" },
  { city: "Kolkata", state: "West Bengal", country: "India", lat: 22.5726, lng: 88.3639, suggestedCode: "CCU" },
];
