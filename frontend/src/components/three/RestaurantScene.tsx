import {
  Component,
  Suspense,
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { Canvas, useThree } from "@react-three/fiber";
import { OrbitControls, ContactShadows } from "@react-three/drei";

import { Vector3 as ThreeVector3 } from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";

import RestaurantModel from "./RestaurantModel";
import Table3D, { getTableDimensions } from "./Table3D";
import { TableChairs } from "./Chair3D";
import TableLabel from "./TableLabel";
import SceneLoader from "./SceneLoader";

import { STATE_COLOR, STATE_LABEL } from "../../types";

import type {
  TState,
  LayoutPoint,
} from "../../types";

import type {
  FloorTable,
  RestaurantZone,
} from "../../types/table.types";

export type CameraView = "perspective" | "top" | "front";

export type Vector3 = [number, number, number];

export interface SceneDimensions {
  width: number;
  depth: number;
  scale: number;
}

export interface RestaurantSceneProps {
  tables: FloorTable[];
  zones?: RestaurantZone[];
  width?: number;
  height?: number;
  entrance?: LayoutPoint | null;
  loading?: boolean;
  connected?: boolean;
  selectedTableId?: string | null;
  onTableSelect?: (table: FloorTable) => void;
  onFallback?: () => void;
  showLabels?: boolean;
  showChairs?: boolean;
  showAIIndicators?: boolean;
  showShadows?: boolean;
  expanded?: boolean;
  className?: string;
}

const WORLD_SIZE = 20;
const WALL_HEIGHT = 2.8;

const VIEW_DIRECTIONS: Record<CameraView, Vector3> = {
  perspective: [0.28, 0.95, 1],
  top: [0, 1, 0.0001],
  front: [0, 0.76, 1],
};

const EMPTY_ZONES: RestaurantZone[] = [];

const TABLE_STATES: TState[] = [
  "FREE",
  "READY",
  "OCCUPIED",
  "EATING",
  "SERVICE_DUE",
  "NEEDS_CLEARING",
];

const CAMERA_VIEWS: {
  value: CameraView;
  label: string;
}[] = [
  { value: "perspective", label: "Perspective" },
  { value: "top", label: "Top view" },
  { value: "front", label: "Front view" },
];

function isPositiveNumber(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value > 0
  );
}

export function getSceneDimensions(
  width: number,
  height: number
): SceneDimensions {
  if (
    !isPositiveNumber(width) ||
    !isPositiveNumber(height)
  ) {
    throw new Error("Invalid restaurant layout dimensions.");
  }

  const scale = WORLD_SIZE / Math.max(width, height);

  return {
    width: width * scale,
    depth: height * scale,
    scale,
  };
}

// Convert layout coordinates into centered Three.js coordinates.
export function toWorldPosition(
  x: number,
  y: number,
  dimensions: SceneDimensions
): Vector3 {
  return [
    x * dimensions.scale - dimensions.width / 2,
    0,
    y * dimensions.scale - dimensions.depth / 2,
  ];
}

function isValidPoint(
  point: LayoutPoint,
  width: number,
  height: number
) {
  return (
    Number.isFinite(point.x) &&
    Number.isFinite(point.y) &&
    point.x >= 0 &&
    point.y >= 0 &&
    point.x <= width &&
    point.y <= height
  );
}

function supportsWebGL() {
  if (typeof document === "undefined") return false;

  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("webgl2");

    if (!context) return false;

    context
      .getExtension("WEBGL_lose_context")
      ?.loseContext();

    return true;
  } catch {
    return false;
  }
}

interface SceneErrorBoundaryProps {
  children: ReactNode;
  onError: () => void;
}

interface SceneErrorBoundaryState {
  failed: boolean;
}

class SceneErrorBoundary extends Component<
  SceneErrorBoundaryProps,
  SceneErrorBoundaryState
> {
  state: SceneErrorBoundaryState = {
    failed: false,
  };

  static getDerivedStateFromError(): SceneErrorBoundaryState {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onError();
  }

  render() {
    return this.state.failed
      ? null
      : this.props.children;
  }
}

function ContextMonitor({
  onError,
}: {
  onError: () => void;
}) {
  const { gl } = useThree();
  const onErrorRef = useRef(onError);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    const canvas = gl.domElement;

    function handleContextLost(event: Event) {
      event.preventDefault();
      onErrorRef.current();
    }

    canvas.addEventListener(
      "webglcontextlost",
      handleContextLost
    );

    return () => {
      canvas.removeEventListener(
        "webglcontextlost",
        handleContextLost
      );
    };
  }, [gl]);

  return null;
}

interface SceneCameraProps {
  dimensions: SceneDimensions;
  view: CameraView;
  resetKey: number;
}

function SceneCamera({
  dimensions,
  view,
  resetKey,
}: SceneCameraProps) {
  const controls = useRef<OrbitControlsImpl | null>(null);

  const { camera, invalidate, size } = useThree();

  const sceneSize = Math.max(dimensions.width, dimensions.depth);
  const aspect = size.width / Math.max(1, size.height);

  useLayoutEffect(() => {
    if (!("fov" in camera) || !size.width || !size.height) return;

    const direction = new ThreeVector3(...VIEW_DIRECTIONS[view]).normalize();
    const right = camera.up.clone().cross(direction).normalize();
    const up = direction.clone().cross(right);
    const halfWidth = dimensions.width / 2;
    const halfDepth = dimensions.depth / 2;
    const corners: ThreeVector3[] = [];

    for (const x of [-halfWidth, halfWidth]) {
      for (const z of [-halfDepth, halfDepth]) {
        corners.push(new ThreeVector3(x, -0.24, z));
        // Only the left and back edges have walls.
        if (x < 0 || z < 0) corners.push(new ThreeVector3(x, WALL_HEIGHT, z));
      }
    }

    // At each corner, account for perspective and leave a margin on each edge.
    function fitAxis(axis: ThreeVector3, slope: number) {
      let min = Infinity;
      let max = -Infinity;
      for (const corner of corners) {
        const offset = corner.dot(axis);
        const depth = corner.dot(direction) * slope;
        min = Math.min(min, offset - depth);
        max = Math.max(max, offset + depth);
      }
      return { center: (min + max) / 2, distance: (max - min) / (2 * slope) };
    }

    const slope = Math.tan((camera.fov * Math.PI) / 360) * 0.91;
    const horizontal = fitAxis(right, slope * aspect);
    const vertical = fitAxis(up, slope);
    const target = right.multiplyScalar(horizontal.center)
      .addScaledVector(up, vertical.center);
    const distance = Math.max(horizontal.distance, vertical.distance);

    camera.position.copy(target).addScaledVector(direction, distance);
    camera.lookAt(target);
    camera.zoom = 1;

    camera.updateProjectionMatrix();

    if (controls.current) {
      controls.current.target.copy(target);
      controls.current.update();
    }

    invalidate();
  }, [
    camera,
    aspect,
    dimensions.width,
    dimensions.depth,
    size.width,
    size.height,
    view,
    resetKey,
    invalidate,
  ]);

  return (
    <OrbitControls
      ref={controls}
      makeDefault
      enableDamping
      dampingFactor={0.08}
      enableRotate={view !== "top"}
      enablePan
      enableZoom
      minDistance={3}
      maxDistance={sceneSize * Math.max(8, 2 / (aspect || 1))}
      minZoom={0.5}
      maxZoom={3}
      minPolarAngle={0}
      maxPolarAngle={Math.PI / 2 - 0.05}
      rotateSpeed={0.65}
      zoomSpeed={0.85}
      panSpeed={0.8}
    />
  );
}

const SceneLighting = memo(function SceneLighting({
  shadows,
}: {
  shadows: boolean;
}) {
  return (
    <>
      <ambientLight intensity={0.65} />

      <hemisphereLight
        args={["#FFF7E9", "#8C8277", 1.1]}
      />

      <directionalLight
        position={[8, 16, 10]}
        intensity={2}
        color="#FFF3E0"
        castShadow={shadows}
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-camera-left={-16}
        shadow-camera-right={16}
        shadow-camera-top={16}
        shadow-camera-bottom={-16}
        shadow-normalBias={0.035}
        shadow-bias={-0.0001}
      />

      <directionalLight
        position={[-8, 7, -6]}
        intensity={0.65}
        color="#E2E8F0"
      />
    </>
  );
});

interface EntranceMarkerProps {
  entrance: LayoutPoint;
  dimensions: SceneDimensions;
}

const EntranceMarker = memo(function EntranceMarker({
  entrance,
  dimensions,
}: EntranceMarkerProps) {
  const position = toWorldPosition(
    entrance.x,
    entrance.y,
    dimensions
  );

  return (
    <group
      name="restaurant-entrance"
      position={position}
    >
      <mesh
        position={[0, 0.025, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
      >
        <ringGeometry args={[0.32, 0.43, 24]} />

        <meshBasicMaterial color="#F36B36" />
      </mesh>

      <mesh
        position={[0, 0.03, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
      >
        <circleGeometry args={[0.3, 24]} />

        <meshBasicMaterial
          color="#F36B36"
          transparent
          opacity={0.2}
          depthWrite={false}
        />
      </mesh>

      <mesh position={[0, 0.18, 0]}>
        <cylinderGeometry
          args={[0.035, 0.035, 0.3, 8]}
        />

        <meshStandardMaterial color="#F36B36" />
      </mesh>

      <mesh position={[0, 0.36, 0]}>
        <sphereGeometry args={[0.08, 8, 6]} />

        <meshBasicMaterial color="#F36B36" />
      </mesh>
    </group>
  );
});

interface SceneTableProps {
  table: FloorTable;
  dimensions: SceneDimensions;
  selected: boolean;
  connected: boolean;
  showLabels: boolean;
  showChairs: boolean;
  showAIIndicators: boolean;
  shadows: boolean;
  onSelect?: (table: FloorTable) => void;
}

const SceneTable = memo(function SceneTable({
  table,
  dimensions,
  selected,
  connected,
  showLabels,
  showChairs,
  showAIIndicators,
  shadows,
  onSelect,
}: SceneTableProps) {
  const detailedLabel = selected || showAIIndicators;
  const position = useMemo(
    () =>
      toWorldPosition(
        table.x,
        table.y,
        dimensions
      ),
    [table.x, table.y, dimensions]
  );

  const tableDimensions = useMemo(
    () => getTableDimensions(table, dimensions.scale),
    [table, dimensions.scale]
  );

  const rotation =
    typeof table.rotation === "number" &&
    Number.isFinite(table.rotation)
      ? -(table.rotation * Math.PI) / 180
      : 0;

  return (
    <group name={`restaurant-table-${table.id}`}>
      {/* Table3D handles its own world position. */}
      <Table3D
        table={table}
        dimensions={dimensions}
        selected={selected}
        connected={connected}
        showLabels={false}
        showAIIndicators={false}
        showStatusRing
        showTableware={false}
        shadows={shadows}
        woodFinish="walnut"
        onSelect={onSelect}
      />

      {showChairs && (
        <group
          position={position}
          rotation={[0, rotation, 0]}
        >
          <TableChairs
            table={table}
            dimensions={tableDimensions}
            style="modern"
            woodFinish="walnut"
            upholsteryColor="#D8C6AD"
            shadows={shadows}
          />
        </group>
      )}

      {/* Labels stay independent of furniture rotation. */}
      {showLabels && (
        <group position={position}>
          <TableLabel
            table={table}
            position={[
              0,
              tableDimensions.height + 0.8,
              0,
            ]}
            mode={detailedLabel ? "detailed" : "compact"}
            distanceFactor={detailedLabel ? 13 : 16}
            selected={selected}
            connected={connected}
            showGuests
            showCapacity
            showWaiter
            showDishes
            showDuration
            showConfidence={showAIIndicators}
            onSelect={
              onSelect
                ? () => onSelect(table)
                : undefined
            }
          />
        </group>
      )}
    </group>
  );
});

interface RestaurantWorldProps {
  tables: FloorTable[];
  zones: RestaurantZone[];
  dimensions: SceneDimensions;
  entrance?: LayoutPoint | null;
  cameraView: CameraView;
  resetKey: number;
  selectedTableId?: string | null;
  connected: boolean;
  showLabels: boolean;
  showChairs: boolean;
  showAIIndicators: boolean;
  shadows: boolean;
  onTableSelect?: (table: FloorTable) => void;
}

function RestaurantWorld({
  tables,
  zones,
  dimensions,
  entrance,
  cameraView,
  resetKey,
  selectedTableId,
  connected,
  showLabels,
  showChairs,
  showAIIndicators,
  shadows,
  onTableSelect,
}: RestaurantWorldProps) {
  return (
    <>
      <color attach="background" args={["#EAE7E1"]} />

      <SceneLighting shadows={shadows} />

      <SceneCamera
        dimensions={dimensions}
        view={cameraView}
        resetKey={resetKey}
      />

      <RestaurantModel
        dimensions={dimensions}
        zones={zones}
        floorMaterial="oak"
        wallHeight={WALL_HEIGHT}
        showWalls
        showWindows
        showEntrance={false}
        showReception={false}
        showPlants
        showZones={zones.length > 0}
        shadows={shadows}
      />

      {entrance && (
        <EntranceMarker
          entrance={entrance}
          dimensions={dimensions}
        />
      )}

      {tables.map((table) => (
        <SceneTable
          key={table.id}
          table={table}
          dimensions={dimensions}
          selected={selectedTableId === table.id}
          connected={connected}
          showLabels={showLabels}
          showChairs={showChairs}
          showAIIndicators={showAIIndicators}
          shadows={shadows}
          onSelect={onTableSelect}
        />
      ))}

      {shadows && (
        <ContactShadows
          position={[0, 0.015, 0]}
          opacity={0.25}
          scale={[dimensions.width, dimensions.depth]}
          blur={2.5}
          far={4}
          resolution={256}
          frames={1}
        />
      )}
    </>
  );
}

interface CameraButtonProps {
  active?: boolean;
  children: ReactNode;
  onClick: () => void;
}

function CameraButton({
  active,
  children,
  onClick,
}: CameraButtonProps) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`inline-flex min-h-[40px] items-center justify-center rounded-lg border px-3 py-2 text-xs font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500 motion-reduce:transition-none ${
        active
          ? "border-brand-200 bg-brand-50 text-brand-700"
          : "border-neutral-200 bg-white text-muted hover:bg-neutral-50 hover:text-heading"
      }`}
    >
      {children}
    </button>
  );
}

interface SceneToggleProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

function SceneToggle({
  label,
  checked,
  onChange,
}: SceneToggleProps) {
  return (
    <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-2 text-xs font-medium text-muted sm:text-sm">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) =>
          onChange(event.target.checked)
        }
        className="h-4 w-4 shrink-0 cursor-pointer accent-brand-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500"
      />

      <span className="break-words">
        {label}
      </span>
    </label>
  );
}

export function RestaurantScene({
  tables,
  zones = EMPTY_ZONES,
  width,
  height,
  entrance = null,
  loading = false,
  connected = false,
  selectedTableId = null,
  onTableSelect,
  onFallback,
  showLabels = true,
  showChairs = true,
  showAIIndicators = false,
  showShadows = true,
  expanded = false,
  className = "",
}: RestaurantSceneProps) {
  const [cameraView, setCameraView] =
    useState<CameraView>("perspective");

  const [resetKey, setResetKey] = useState(0);
  const [sceneKey, setSceneKey] = useState(0);

  const [webGLSupported, setWebGLSupported] =
    useState<boolean | null>(null);

  const [renderError, setRenderError] = useState(false);

  const [labelsVisible, setLabelsVisible] =
    useState(showLabels);

  const [chairsVisible, setChairsVisible] =
    useState(showChairs);

  const [confidenceVisible, setConfidenceVisible] =
    useState(showAIIndicators);

  const [shadowsEnabled, setShadowsEnabled] =
    useState(showShadows);

  useEffect(() => {
    setWebGLSupported(supportsWebGL());
  }, []);

  useEffect(() => {
    setLabelsVisible(showLabels);
  }, [showLabels]);

  useEffect(() => {
    setChairsVisible(showChairs);
  }, [showChairs]);

  useEffect(() => {
    setConfidenceVisible(showAIIndicators);
  }, [showAIIndicators]);

  useEffect(() => {
    setShadowsEnabled(showShadows);
  }, [showShadows]);

  const dimensions = useMemo(() => {
    if (
      !isPositiveNumber(width) ||
      !isPositiveNumber(height)
    ) {
      return null;
    }

    return getSceneDimensions(width, height);
  }, [width, height]);

  const validTables = useMemo(() => {
    if (
      !dimensions ||
      width === undefined ||
      height === undefined
    ) {
      return [];
    }

    const seenIds = new Set<string>();

    return tables.filter((table) => {
      if (
        seenIds.has(table.id) ||
        !isValidPoint(table, width, height)
      ) {
        return false;
      }

      seenIds.add(table.id);

      return true;
    });
  }, [tables, width, height, dimensions]);

  const validEntrance = useMemo(() => {
    if (
      !entrance ||
      !dimensions ||
      width === undefined ||
      height === undefined
    ) {
      return null;
    }

    return isValidPoint(entrance, width, height)
      ? entrance
      : null;
  }, [entrance, width, height, dimensions]);

  const excludedTables = tables.length - validTables.length;

  const initialLoading =
    webGLSupported === null || (loading && !dimensions);

  const sceneReady =
    !initialLoading &&
    webGLSupported === true &&
    !renderError &&
    dimensions !== null;

  function changeCamera(view: CameraView) {
    setCameraView(view);
    setResetKey((current) => current + 1);
  }

  function resetCamera() {
    changeCamera("perspective");
  }

  function retryScene() {
    setRenderError(false);
    setWebGLSupported(supportsWebGL());
    setSceneKey((current) => current + 1);
    resetCamera();
  }

  function handleRenderError() {
    setRenderError(true);
  }

  return (
    <section
      aria-label="3D restaurant floor"
      aria-busy={initialLoading}
      className={`w-full min-w-0 overflow-hidden rounded-card border border-neutral-200 bg-white ${className}`}
    >
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 p-4 sm:p-5">
        <div className="min-w-0">
          <h2 className="m-0 text-base font-semibold text-heading sm:text-lg">
            3D Restaurant
          </h2>

          <p className="mb-0 mt-1 text-xs leading-relaxed text-muted sm:text-sm">
            Explore your restaurant and monitor table activity.
          </p>
        </div>

        <span
          role="status"
          className={`inline-flex items-center gap-2 text-xs font-medium ${
            connected
              ? "text-green-700"
              : "text-amber-700"
          }`}
        >
          <span
            aria-hidden="true"
            className={`h-2 w-2 shrink-0 rounded-full ${
              connected
                ? "bg-green-500"
                : "bg-amber-500"
            }`}
          />

          {connected ? "Live" : "Live updates unavailable"}
        </span>
      </header>

      <div className="flex flex-col gap-3 border-b border-neutral-200 px-4 py-3 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between sm:px-5">
        <div
          role="group"
          aria-label="Camera controls"
          className="flex min-w-0 flex-wrap items-center gap-2"
        >
          {CAMERA_VIEWS.map(({ value, label }) => (
            <CameraButton
              key={value}
              active={cameraView === value}
              onClick={() => changeCamera(value)}
            >
              {label}
            </CameraButton>
          ))}

          <CameraButton onClick={resetCamera}>
            Reset camera
          </CameraButton>
        </div>

        {onFallback && (
          <button
            type="button"
            onClick={onFallback}
            className="inline-flex min-h-[40px] w-full shrink-0 items-center justify-center gap-2 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs font-medium text-muted transition-colors hover:bg-neutral-50 hover:text-heading focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500 motion-reduce:transition-none sm:w-auto"
          >
            <FloorPlanIcon />
            Switch to 2D
          </button>
        )}
      </div>

      {!connected && sceneReady && validTables.length > 0 && (
        <div
          role="status"
          className="border-b border-amber-100 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-700 sm:px-5"
        >
          Displayed table information may not be up to date.
        </div>
      )}

      {dimensions !== null && excludedTables > 0 && (
        <div
          role="status"
          className="border-b border-amber-100 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-700 sm:px-5"
        >
          {excludedTables}{" "}
          {excludedTables === 1
            ? "table could"
            : "tables could"}{" "}
          not be displayed because layout information is
          incomplete or duplicated.
        </div>
      )}

      <div
        className={`relative isolate w-full min-w-0 overflow-hidden bg-[#EAE7E1] ${
          expanded
            ? "h-[78dvh] min-h-[420px] sm:min-h-[520px] lg:min-h-[580px] 2xl:min-h-[640px]"
            : "h-[360px] sm:h-[440px] lg:h-[500px] 2xl:h-[560px]"
        }`}
      >
        {initialLoading ? (
          <SceneLoader
            mode="initializing"
            title="Preparing restaurant"
            description="Loading your restaurant layout."
            showProgress={false}
          />
        ) : !dimensions ? (
          <SceneLoader
            mode="error"
            title="Restaurant layout unavailable"
            description="The restaurant layout could not be loaded."
            onFallback={onFallback}
          />
        ) : !webGLSupported ? (
          <SceneLoader
            mode="unsupported"
            title="3D view unavailable"
            description="Your browser or device does not currently support the 3D view."
            onRetry={retryScene}
            onFallback={onFallback}
          />
        ) : renderError ? (
          <SceneLoader
            mode="error"
            title="Unable to display 3D view"
            description="Try again or continue using the 2D floor plan."
            onRetry={retryScene}
            onFallback={onFallback}
          />
        ) : (
          <SceneErrorBoundary
            key={sceneKey}
            onError={handleRenderError}
          >
            <Canvas
              shadows={shadowsEnabled}
              frameloop="demand"
              dpr={[1, 1.5]}
              camera={{
                position: [17, 18, 21],
                fov: 45,
                near: 0.1,
                far: 500,
              }}
              gl={{
                antialias: true,
                alpha: false,
                powerPreference: "default",
              }}
              style={{
                width: "100%",
                height: "100%",
                touchAction: "none",
              }}
            >
              <ContextMonitor
                onError={handleRenderError}
              />

              <Suspense fallback={null}>
                <RestaurantWorld
                  tables={validTables}
                  zones={zones}
                  dimensions={dimensions}
                  entrance={validEntrance}
                  cameraView={cameraView}
                  resetKey={resetKey}
                  selectedTableId={selectedTableId}
                  connected={connected}
                  showLabels={labelsVisible}
                  showChairs={chairsVisible}
                  showAIIndicators={confidenceVisible}
                  shadows={shadowsEnabled}
                  onTableSelect={onTableSelect}
                />
              </Suspense>
            </Canvas>
          </SceneErrorBoundary>
        )}

        {sceneReady && (
          <div className="pointer-events-none absolute bottom-3 left-3 z-10 max-w-[calc(100%-24px)] rounded-lg border border-white/70 bg-white/95 px-3 py-2 text-xs shadow-sm sm:bottom-4 sm:left-4">
            <p className="m-0 font-medium tabular-nums text-heading">
              {validTables.length}{" "}
              {validTables.length === 1
                ? "table"
                : "tables"}
            </p>

            {validTables.length === 0 && (
              <p className="mb-0 mt-1 text-muted">
                No mapped tables available.
              </p>
            )}

            {loading && (
              <p className="mb-0 mt-1 text-muted">
                Updating information...
              </p>
            )}
          </div>
        )}
      </div>

      {sceneReady && (
        <>
          <div
            role="group"
            aria-label="Display preferences"
            className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-neutral-200 px-4 py-3 sm:px-5"
          >
            <SceneToggle
              label="Table labels"
              checked={labelsVisible}
              onChange={setLabelsVisible}
            />

            <SceneToggle
              label="Chairs"
              checked={chairsVisible}
              onChange={setChairsVisible}
            />

            <SceneToggle
              label="Shadows"
              checked={shadowsEnabled}
              onChange={setShadowsEnabled}
            />

            <SceneToggle
              label="Event confidence"
              checked={confidenceVisible}
              onChange={setConfidenceVisible}
            />
          </div>

          <div
            role="group"
            aria-label="Table status legend"
            className="flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-neutral-200 bg-neutral-50 px-4 py-4 sm:px-5"
          >
            {TABLE_STATES.map((state) => (
              <div
                key={state}
                className="inline-flex max-w-full min-w-0 items-center gap-2 text-xs text-muted"
              >
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{
                    backgroundColor: STATE_COLOR[state],
                  }}
                />

                <span className="min-w-0 break-words">
                  {STATE_LABEL[state]}
                </span>
              </div>
            ))}

            {validEntrance && (
              <div className="inline-flex items-center gap-2 text-xs text-muted">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 shrink-0 rounded-full border-2 border-brand-500"
                />

                Entrance
              </div>
            )}
          </div>

          <footer className="border-t border-neutral-200 px-4 py-3 sm:px-5">
            <p className="m-0 text-[11px] leading-relaxed text-muted">
              Furniture and interior details are illustrative.
              Table positions and activity reflect the received
              restaurant data.
            </p>

            {confidenceVisible && (
              <p className="mb-0 mt-1 text-[11px] leading-relaxed text-muted">
                Event confidence describes individual detection
                events, not overall model accuracy.
              </p>
            )}
          </footer>
        </>
      )}
    </section>
  );
}

function FloorPlanIcon() {
  return (
    <svg
      className="h-4 w-4 shrink-0"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M3 9h18M10 9v12M15 3v6" />
    </svg>
  );
}

export default RestaurantScene;