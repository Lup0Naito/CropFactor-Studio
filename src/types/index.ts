export type CameraSystem = 'OM-System' | 'Fujifilm' | 'Lumix' | 'Ricoh' | 'Sony' | 'Other';
export type LensMount = 'MFT' | 'X-Mount' | 'GFX' | 'FE-Mount' | 'Fixed';

export interface CameraBody {
  id: string;
  brand: 'OM-System' | 'Olympus' | 'Fujifilm' | 'Panasonic Lumix' | 'Ricoh' | 'Sony';
  system: CameraSystem;
  model: string;
  releaseYear: number;
  mount: LensMount;
  sensorType: string;
  sensorSizeMm: string;
  cropFactor: number;
  megapixels: number;
  baseIso: number;
  maxIso: number;
  ibisStops: number;
  highResMp?: number;
  weatherSealed: boolean;
  /** Default AI Denoise tuning multiplier for this sensor's high-ISO noise floor */
  noiseProfile: {
    baseNoiseIso: number;
    lumaFactor: number;
    chromaFactor: number;
    detailPreservation: number;
    pixelPitchUm: number;
  };
  colorScience: string[];
  fixedLensId?: string;
  exifAliases: string[];
  notes: string;
}

export interface LensOpticalProfile {
  /** Brown-Conrady k1 radial distortion (-0.25..+0.25; negative=barrel, positive=pincushion) */
  distortionK1: number;
  /** Secondary radial distortion term k2 */
  distortionK2: number;
  /** Lateral Chromatic Aberration Red channel radial scale offset (e.g., 0.0012) */
  caRed: number;
  /** Lateral Chromatic Aberration Blue channel radial scale offset (e.g., -0.0010) */
  caBlue: number;
  /** Purple/green longitudinal CA fringe tendency (0..100) */
  loCaTendency: number;
  /** Corner vignetting correction amount (0..100) */
  vignetteStrength: number;
  /** Vignetting midpoint (0..100) */
  vignetteMidpoint: number;
  /** Optimal sharpness aperture f-stop */
  sweetSpotFStop: number;
  /** Diffraction onset f-stop on native sensor */
  diffractionOnsetFStop: number;
}

export interface LensProfile {
  id: string;
  brand:
    | 'OM-System'
    | 'Olympus'
    | 'Fujifilm'
    | 'Voigtländer'
    | 'Laowa'
    | 'Panasonic Lumix'
    | 'Leica DG'
    | 'Sigma'
    | 'Tamron'
    | 'Viltrox'
    | 'TTArtisan'
    | '7Artisans'
    | 'Mitakon'
    | 'Samyang'
    | 'SG-Image'
    | 'Ricoh'
    | 'Sony'
    | 'ZEISS'
    | 'Sirui'
    | 'Meike'
    | 'Thypoch';
  tier: 'Native PRO / Red Badge' | 'Native Standard / Prime' | 'Native GF Medium Format' | 'Third-Party Autofocus' | 'Third-Party Manual / Specialty';
  name: string;
  mount: LensMount;
  focalMin: number;
  focalMax: number;
  maxAperture: number;
  maxApertureTele?: number;
  minAperture: number;
  autofocus: boolean;
  stabilized: boolean;
  weatherSealed: boolean;
  filterThreadMm?: number;
  weightGrams: number;
  optical: LensOpticalProfile;
  exifAliases: string[];
  notes?: string;
}

export interface PhotoExif {
  make?: string;
  model?: string;
  lensModel?: string;
  focalLength?: number;
  focalLength35mm?: number;
  fNumber?: number;
  exposureTime?: number; // seconds, e.g. 0.004 = 1/250
  shutterDisplay?: string;
  iso?: number;
  exposureBias?: number;
  dateTimeOriginal?: string;
  width: number;
  height: number;
  previewWidth?: number;
  previewHeight?: number;
  fileSizeBytes?: number;
  highResMode?: string;
  whiteBalance?: string;
  meteringMode?: string;
  filmSimulation?: string;
  filmSimulationSource?: string;
  otherComment?: string;
  rawExifTags?: Record<string, string>;
  matchedBodyId?: string;
  matchedLensId?: string;
  rawFormat?: 'ORF' | 'RAF' | 'RW2' | 'DNG' | 'ARW' | 'JPEG' | 'PNG' | 'WEBP' | 'TIFF';
}

export interface HslAdjustment {
  hue: number; // -100..100
  saturation: number; // -100..100
  luminance: number; // -100..100
}

export type HslChannel = 'red' | 'orange' | 'yellow' | 'green' | 'aqua' | 'blue' | 'purple' | 'magenta';

export interface CropRect {
  x: number; // Normalized [0..1] left offset
  y: number; // Normalized [0..1] top offset
  w: number; // Normalized [0..1] width
  h: number; // Normalized [0..1] height
}

export type CropAspectPreset =
  | 'original'
  | 'free'
  | '4:3'
  | '3:2'
  | '16:9'
  | '1:1'
  | '4:5'
  | '5:4'
  | '2:3'
  | '3:4'
  | '9:16'
  | '65:24'
  | '2.39:1'
  | 'custom';

export type CropGuideType = 'thirds' | 'golden' | 'grid' | 'diagonal' | 'center' | 'none';
export type AiSharpenSubject = 'auto' | 'people' | 'animals' | 'landscapes';

export interface EditSettings {
  // Light & Tone
  exposure: number; // -4..+4 EV
  contrast: number; // -100..100
  highlights: number; // -100..100
  shadows: number; // -100..100
  whites: number; // -100..100
  blacks: number; // -100..100

  // White Balance & Color
  temperature: number; // -100..100 (Cool to Warm)
  tint: number; // -100..100 (Green to Magenta)
  wbShiftR: number; // -9..+9 (Fujifilm WB Shift Red)
  wbShiftB: number; // -9..+9 (Fujifilm WB Shift Blue)
  vibrance: number; // -100..100
  saturation: number; // -100..100
  clarity: number; // -100..100
  texture: number; // -100..100

  // Film Simulation & Brand Color Science
  filmSimulation: string; // ID from FILM_SIMULATIONS
  filmIntensity: number; // 0..100
  colorChromeEffect: number; // 0..100 (Fujifilm deep color contrast)
  colorChromeFxBlue: number; // 0..100 (Fujifilm sky blue depth)
  grainAmount: number; // 0..100
  grainSize: number; // 1..3

  // AI Features
  aiDenoiseEnabled: boolean;
  aiDenoiseLuma: number; // 0..100
  aiDenoiseChroma: number; // 0..100
  aiDenoiseDetail: number; // 0..100
  aiNeuralModelId?: string; // Selected offline ONNX model ID (e.g. 'scunet-real-psnr')
  aiNeuralBlend: number; // 0..100 blend strength when local neural denoise pass has been computed
  aiUnblurEnabled?: boolean;
  aiUnblurMode?: 'focus' | 'motion';
  aiUnblurStrength?: number; // 0..100
  aiUnblurRadius?: number; // 0.8..4.0 px
  aiUnblurAngle?: number; // 0..180 deg (directional motion shake angle)
  aiUnblurSuppressHalo?: number; // 0..100 halo & bokeh protection
  aiUnblurModelId?: string; // Selected offline ONNX unblur/deblur model ID
  aiUnblurNeuralBlend?: number; // 0..100 blend strength when local neural unblur pass has been computed
  aiUnblurDetailProtect?: number; // 0..100 high-frequency original micro-detail protection against neural smoothing
  aiSharpenEnabled: boolean;
  aiSharpenAmount: number; // 0..100
  aiSharpenRadius: number; // 0.5..3.0
  aiSharpenSubject?: AiSharpenSubject;
  aiSharpenTextureBoost?: number; // 0..100 (fur, feathers, hair, foliage micro-detail)
  aiSharpenMasking?: number; // 0..100 (noise, bokeh & smooth sky background protection)
  aiSharpenHaloSuppress?: number; // 0..100 (asymmetric bright/dark edge halo clamp)
  aiSharpenSkinProtect?: number; // 0..100 (YCbCr smooth skin shield for People/Auto)
  aiSharpenModelId?: string; // Selected offline ONNX sharpening model ID
  aiSharpenNeuralBlend?: number; // 0..100 blend strength when local neural sharpen pass has been computed
  aiDiffractionComp: number; // 0..100
  aiDehaze: number; // -50..100
  aiSkyEnhance: number; // 0..100
  aiSkyTemp: number; // -50..50
  aiSubjectPop: number; // 0..100
  aiSuperRes2x: boolean; // Applied at export

  // OM-System Live GND (Graduated ND Simulator)
  liveGndEnabled: boolean;
  liveGndStops: number; // 0..3 EV (GND2, GND4, GND8)
  liveGndPosition: number; // 10..90 (% from top)
  liveGndSoftness: number; // 5..60 (%)
  liveGndAngle: number; // -45..45 deg

  // Optical Lens Corrections
  lensCorrectionEnabled: boolean;
  overrideLensId?: string;
  overrideBodyId?: string;
  distortionAmount: number; // -100..100 (added or scaled from profile)
  useProfileDistortion: boolean;
  caLateralEnabled: boolean;
  caRedScale: number; // -100..100
  caBlueScale: number; // -100..100
  caDefringePurple: number; // 0..100
  caDefringeGreen: number; // 0..100
  vignetteCorrection: number; // -100..100
  creativeVignette: number; // -100..100

  // Geometry & Crop
  rotation: number; // -45..45 deg
  perspectiveV: number; // -50..50
  perspectiveH: number; // -50..50
  aspectRatio: CropAspectPreset;
  cropRect?: CropRect; // Normalized [0..1] crop frame relative to quarter-turn oriented image
  cropLocked?: boolean; // Lock aspect ratio during mouse corner/edge drag
  customAspectW?: number;
  customAspectH?: number;
  cropOverlayGuide?: CropGuideType;
  quarterTurns?: 0 | 1 | 2 | 3; // Discrete 90deg clockwise rotations
  flipH: boolean;
  flipV: boolean;

  // Astrophotography Suite (PixInsight / Siril-inspired RAW night-sky pipeline)
  astroBgExtract?: number; // 0..100 Automatic Background Extraction (2D polynomial light-pollution gradient removal)
  astroBgNeutralize?: number; // 0..100 Background Neutralization (neutralizes orange/green urban skyglow)
  astroArcsinhStretch?: number; // 0..100 Color-Preserving Arcsinh Non-Linear Stretch
  astroBlackPoint?: number; // 0..100 Sky Black Point pedestal
  astroScnrGreen?: number; // 0..100 SCNR (Subtractive Chromatic Noise Reduction — green cast removal)
  astroStarReduction?: number; // 0..100 Morphological Star Reduction
  astroStarColor?: number; // -50..100 Star Halo Spectral Color Vibrance
  astroHAlphaBoost?: number; // 0..100 H-Alpha (656.3nm) Emission Nebula Boost
  astroDustContrast?: number; // 0..100 Star-Protected Dark Nebula & Milky Way Dust Local Contrast
  astroHotPixelRemoval?: number; // 0..100 Isolated Long-Exposure Hot Pixel Rejection

  // HSL Mixer
  hsl: Record<HslChannel, HslAdjustment>;
}

export type BorderTemplateId =
  | 'gallery-mat'
  | 'instant-film'
  | 'xpan-cinema'
  | 'fujifilm-strip'
  | 'om-minimal-bar'
  | 'film-contact'
  | 'medium-format-120'
  | 'slide-mount'
  | 'darkroom-print'
  | 'ambient-blur'
  | 'editorial-split';

export type BorderAspect =
  | 'auto'
  | '65:24'
  | '2.39:1'
  | '16:9'
  | '3:2'
  | '4:3'
  | '5:4'
  | '1:1'
  | '4:5'
  | '3:4';

export interface BorderSettings {
  enabled: boolean;
  template: BorderTemplateId;
  aspect: BorderAspect;
  /** Optional photo crop inside the border frame (e.g. '65:24' for XPan or '1:1' for Polaroid!) */
  photoCropAspect?: BorderAspect;
  /** Pan offset (-50..+50%) when photoCropAspect crops the photo vertically or horizontally */
  photoCropOffset?: number;
  paddingPct: number; // 2..20
  bottomBarScale: number; // 0.7..2.4
  bgColor: string;
  textColor: string;
  accentColor: string;
  fontFamily: 'sans' | 'serif' | 'mono';
  fontSizeScale: number; // 0.7..1.5
  cornerRadius: number; // 0..24
  dropShadow: boolean;
  showBrandBadge: boolean;
  showCamera: boolean;
  showLens: boolean;
  showFocalLength: boolean;
  showFocal35mm: boolean;
  showAperture: boolean;
  showShutter: boolean;
  showIso: boolean;
  showDate: boolean;
  showFilmSim: boolean;
  photographerName: string;
  instagramHandle: string;
  customCaption: string;
  // Manual overrides (useful for adapted/manual lenses like Voigtländer/Laowa)
  overrideCameraText: string;
  overrideLensText: string;
  overrideFilmSimText?: string;
}

export type ColorLabel = 'none' | 'red' | 'yellow' | 'green' | 'blue' | 'purple';
export type FlagStatus = 'none' | 'pick' | 'reject';

export interface CatalogPhoto {
  id: string;
  filename: string;
  filePath?: string; // native disk path when in Electron
  dataUrl: string; // display/working image data URL or object URL
  thumbUrl: string;
  importedAt: string;
  exif: PhotoExif;
  edits: EditSettings;
  border: BorderSettings;
  rating: number; // 0..5
  flag: FlagStatus;
  colorLabel: ColorLabel;
  albums: string[];
  tags: string[];
  isSample?: boolean;
  isExportedCopy?: boolean;
}

export interface AppSettings {
  editedPhotosDir?: string;
  editedPhotosSetupDone?: boolean;
}

export interface CatalogAlbum {
  id: string;
  name: string;
  parentId?: string;
  createdAt: string;
}

export interface UserPreset {
  id: string;
  name: string;
  category: 'OM-System' | 'Fujifilm' | 'AI' | 'Custom';
  edits: Partial<EditSettings>;
}

export interface CustomLutRecord {
  id: string;
  name: string;
  filename: string;
  type: '3d' | '1d';
  size: number;
  domainMin: [number, number, number];
  domainMax: [number, number, number];
  valueMin: number;
  valueMax: number;
  dataBase64: string;
  importedAt: string;
  origin?: 'imported' | 'created';
}

export type WorkspaceTab = 'catalog' | 'develop' | 'border';

export interface ImportedNativePhoto {
  filePath: string;
  filename: string;
  rawFormat: string;
  width: number;
  height: number;
  fileSizeBytes?: number;
  thumbUrl?: string;
  dataUrl?: string;
  exifBufferBase64?: string;
  previewExifBase64?: string;
}

export interface OfflineAiModelInfo {
  id: string;
  category: 'denoise' | 'deblur' | 'sharpen' | 'upscale';
  scale: number;
  name: string;
  architecture: string;
  sizeMb: number;
  description: string;
  installed: boolean;
  isCustom: boolean;
  downloading: boolean;
  diskBytes: number;
  modelsDir: string;
}

export interface AiDownloadProgress {
  modelId: string;
  fileIndex: number;
  fileCount: number;
  filename: string;
  receivedBytes: number;
  totalBytes: number;
  percent: number;
}

export interface AiDenoiseTileProgress {
  modelId: string;
  tile: number;
  totalTiles: number;
  percent: number;
  providerUsed: string;
}

export interface ElectronAPI {
  isElectron: boolean;
  platform?: string;
  arch?: string;
  pickImageFiles: () => Promise<string[]>;
  pickFolder: () => Promise<string[]>;
  importSingleFile: (filePath: string) => Promise<ImportedNativePhoto | null>;
  readFullImage: (filePath: string) => Promise<string | null>;
  readExifHeader: (filePath: string) => Promise<
    | string
    | {
        exifBufferBase64: string;
        previewExifBase64?: string;
        fileSizeBytes?: number;
      }
    | null
  >;
  saveExportedImage: (options: { defaultName: string; dataUrl: string; format: 'jpeg' | 'png' | 'webp'; sourceFilePath?: string }) => Promise<{ saved: boolean; filePath?: string; error?: string }>;
  pickExportDir: (defaultPath?: string) => Promise<string | null>;
  ensureDir: (dirPath: string) => Promise<{ ok: boolean; dirPath?: string; error?: string }>;
  saveExportToAlbum: (options: {
    rootDir: string;
    albumPathSegments: string[];
    filename: string;
    dataUrl: string;
    sourceFilePath?: string;
  }) => Promise<{ saved: boolean; filePath?: string; filename?: string; fileSizeBytes?: number; error?: string }>;
  openPath: (targetPath: string) => Promise<boolean>;
  showItemInFolder: (targetPath: string) => Promise<boolean>;
  loadCatalogState: () => Promise<{ photos?: CatalogPhoto[]; albums?: CatalogAlbum[]; presets?: UserPreset[]; settings?: AppSettings } | null>;
  saveCatalogState: (state: { photos: CatalogPhoto[]; albums: CatalogAlbum[]; presets: UserPreset[]; settings?: AppSettings }) => Promise<boolean>;
  pickCubeLutFiles: () => Promise<Array<{ filename: string; text: string }>>;
  saveCubeLutFile: (options: { defaultName: string; content: string }) => Promise<{ saved: boolean; filePath?: string; error?: string }>;
  loadCustomLuts: () => Promise<CustomLutRecord[] | null>;
  saveCustomLuts: (luts: CustomLutRecord[]) => Promise<boolean>;
  getAppInfo: () => Promise<{ version: string; platform: string; arch?: string; catalogPath: string; modelsPath?: string; defaultExportDir?: string }>;
  listAiModels: () => Promise<OfflineAiModelInfo[]>;
  downloadAiModel: (modelId: string) => Promise<{ ok: boolean; error?: string }>;
  cancelAiDownload: (modelId: string) => Promise<boolean>;
  deleteAiModel: (modelId: string) => Promise<boolean>;
  importCustomAiModel: (category?: 'denoise' | 'deblur' | 'sharpen' | 'upscale') => Promise<OfflineAiModelInfo | null>;
  runLocalNeuralDenoise: (payload: {
    modelId: string;
    width: number;
    height: number;
    rgbaBase64: string;
  }) => Promise<{ ok: boolean; rgbaBase64?: string; width?: number; height?: number; providerUsed?: string; error?: string }>;
  runLocalNeuralDeblur: (payload: {
    modelId: string;
    width: number;
    height: number;
    rgbaBase64: string;
  }) => Promise<{ ok: boolean; rgbaBase64?: string; width?: number; height?: number; providerUsed?: string; error?: string }>;
  runLocalNeuralSharpen: (payload: {
    modelId: string;
    width: number;
    height: number;
    rgbaBase64: string;
  }) => Promise<{ ok: boolean; rgbaBase64?: string; width?: number; height?: number; providerUsed?: string; error?: string }>;
  runLocalNeuralUpscale: (payload: {
    modelId: string;
    width: number;
    height: number;
    rgbaBase64: string;
  }) => Promise<{ ok: boolean; rgbaBase64?: string; width?: number; height?: number; providerUsed?: string; error?: string }>;
  onAiDownloadProgress: (cb: (data: AiDownloadProgress) => void) => () => void;
  onAiDenoiseProgress: (cb: (data: AiDenoiseTileProgress) => void) => () => void;
  onAiDeblurProgress: (cb: (data: AiDenoiseTileProgress) => void) => () => void;
  onAiSharpenProgress: (cb: (data: AiDenoiseTileProgress) => void) => () => void;
  onAiUpscaleProgress: (cb: (data: AiDenoiseTileProgress) => void) => () => void;
  onMenuAction?: (cb: (action: string) => void) => () => void;
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}
