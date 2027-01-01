//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { FOLIAGE_MAXIMUM_LEVELS, FOLIAGE_MAXIMUM_TYPES } from "./foliagedata.js";
import { SceneError3D } from "./sceneerror3d.js";
import { TERRAIN_MAXIMUM_LAYERS } from "./terraindata.js";


/**
 * @example <caption>구역 이름으로 씬의 값을 읽고 고치기</caption>
 * import { Scene3D, SceneSection3D } from "./vanilla.js";
 * const scene = new Scene3D(document.createElement("canvas").getContext("webgl2"));
 * scene.setSettings(SceneSection3D.shadow, { resolution: 1024, strength: 0.7 });
 * console.log(Object.values(SceneSection3D).filter((section) => scene.getSettings(section) !== null));
 * scene.destroy();
 */


//==============================================================================
// 3D 씬 파일의 꼴. (.scene3d.json, GL 없이 글을 읽고 살피고 쓴다, 러스트 판 src/graphics3d/scene3ddocument.rs 와 같은 표)
// - 맨 위에 kind 와 version 이 있는 JSON 이다. 칸 이름은 엔진 세터의 이름에서 set 을 뗀 것이고, 인자가 여럿인 세터는 객체 하나로 묶는다. (setBloom → bloom { isEnabled, strength, ... })
// - 적지 않은 칸은 엔진의 처음 값이다. null 은 적지 않은 것과 같다.
// - 아래 표가 아는 칸의 이름과 꼴이다. 아는 칸의 꼴이 틀리면 자리(objects[2].position)를 적어 던진다. 모르는 칸은 살피지 않고 읽은 차례 그대로 들고 있다가 저장할 때 그대로 쓴다.
//   (칸이 늘어난 새 파일을 옛 도구로 고쳐도 새 칸이 사라지지 않게, 유니티의 직렬화와 glTF 의 extras 가 모르는 값을 지키는 것과 같은 뜻)
// - 파일 경로는 씬 파일이 든 폴더에서의 자리다. 마디는 / 로 나누고 퍼센트 표기를 쓰지 않는다. (공백과 한글을 그대로 적는다)
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
export const SCENE3D_KIND = "scene3d";
export const SCENE3D_VERSION = 1;

/**
 * 씬 설정의 구역. (Scene3D.getSettings 와 setSettings 가 받는 이름, 씬 파일의 맨 위 칸 이름과 같다)
 * @example <caption>해를 낮추고 안개를 켜기</caption>
 * import { Scene3D, SceneSection3D } from "./vanilla.js";
 * const scene = new Scene3D(document.createElement("canvas").getContext("webgl2"));
 * scene.setSettings(SceneSection3D.light, { sunDirection: [-0.8, -0.3, -0.5] });
 * scene.setSettings(SceneSection3D.fog, { color: [0.6, 0.7, 0.8], startDistance: 10, endDistance: 60 });
 * if (scene.getSettings(SceneSection3D.fog).endDistance !== 60) {
 * 	throw new Error("the fog is not stored");
 * }
 * scene.destroy();
 */
export const SceneSection3D = System.Object.freeze({
	light: "light", // 장면 빛. (LightEnvironment)
	environment: "environment", // 환경과 배경. (EnvironmentMap, ProceduralSky)
	fog: "fog", // 거리 안개.
	shadow: "shadow", // 해 그림자와 점광 그림자. (ShadowMap, ShadowAtlas)
	toon: "toon", // 툰의 빛 반응. (ToonLightResponse, 툰 렌더러의 바깥선 색)
	postProcess: "postProcess", // 후처리. (PostProcessStack)
	screenOutline: "screenOutline", // 화면 바깥선. (ScreenOutline)
	hairShadow: "hairShadow", // 앞머리 그림자. (DrawQueue3D.setHairShadow)
	lightmap: "lightmap", // 구운 폴더의 lightmap.json 경로. (LightmapBake)
	lightProbes: "lightProbes", // 라이트 프로브 자료의 경로. (LightProbeGroup)
	reflectionProbes: "reflectionProbes", // 반사 프로브 목록. (ReflectionProbeGroup)
});

// 고르는 글의 목록. (엔진의 열거 값과 같은 글)
const COLOR_SPACE_LIST = ["gamma", "linear"];
const BAKE_MODE_LIST = ["realtime", "mixed", "baked"];
const COMPARE_FUNCTION_LIST = ["never", "less", "equal", "lessEqual", "greater", "notEqual", "greaterEqual", "always"];
const STENCIL_OPERATION_LIST = ["keep", "zero", "replace", "increment", "decrement", "invert", "incrementWrap", "decrementWrap"];
const CULL_MODE_LIST = ["back", "front", "off"];
const BLEND_MODE_LIST = ["alpha", "premultiplied", "additive"];

// 카메라. (Camera3D, 각은 라디안이고 fieldOfView 는 세로 시야각이다)
const CAMERA_TABLE = {
	name: "string", isOrthographic: "boolean", fieldOfView: "number", orthographicHeight: "number", nearDistance: "number", farDistance: "number",
	eyePosition: "vector3", targetPosition: "vector3", upDirection: "vector3", parent: "string",
	fit: { table: { object: "string", margin: "number" } },
};

// 장면 빛. (LightEnvironment 의 해, 채움 빛, 바탕빛, 점광과 스포트라이트)
const POINT_LIGHT_TABLE = {
	position: "vector3", color: "vector3", intensity: "number", range: "number", decay: "number", rangeExponent: "number", wrap: "number",
	direction: "vector3", innerConeAngle: "number", outerConeAngle: "number", bakeMode: { choice: BAKE_MODE_LIST }, castsShadow: "boolean", shadowNear: "number",
};
const LIGHT_TABLE = {
	sunDirection: "vector3", sunColor: "vector3", skyColor: "vector3", groundColor: "vector3", fillDirection: "vector3", fillColor: "vector3",
	pointLights: { list: { table: POINT_LIGHT_TABLE } }, pointLightLimit: "number", isEnergyNormalized: "boolean",
	sunBakeMode: { choice: BAKE_MODE_LIST }, fillBakeMode: { choice: BAKE_MODE_LIST }, isLightmapDirectional: "boolean", isLightmapBicubic: "boolean",
};

// 환경과 배경.
const SKY_TABLE = {
	sunDirection: "vector3", zenithColor: "vector3", horizonColor: "vector3", groundColor: "vector3", sunsetColor: "vector3",
	sun: { table: { color: "vector3", radius: "number", brightness: "number", glowStrength: "number" } },
};
const ENVIRONMENT_TABLE = {
	file: "file", faceFiles: { list: "file" }, sky: { table: SKY_TABLE }, reflectionResolution: "number", rotation: "number", exposure: "number", reflectionIntensity: "number",
	indirectMode: { choice: ["hemisphere", "sphericalHarmonics"] }, isReflectionEnabled: "boolean", isSkyVisible: "boolean", skyBlur: "number",
	backgroundColor: "vector3", backgroundAlpha: "number", isReflectionProbeBlending: "boolean", isReflectionProbeBoxProjection: "boolean", reflectionProbeResolution: "number",
};

const FOG_TABLE = { isEnabled: "boolean", color: "vector3", startDistance: "number", endDistance: "number" };

// 그림자.
const SHADOW_TABLE = {
	isEnabled: "boolean", resolution: "number", characterResolution: "number", filter: { choice: ["hard", "pcf3x3", "pcss16", "pcss32"] }, strength: "number", depthBias: "number", normalBias: "number", lightAngularRadius: "number",
	focusPosition: "vector3", extent: "number", nearDistance: "number", farDistance: "number", margin: "number", focusStep: "number",
	updateMode: { choice: ["everyFrame", "onChange", "interval"] }, updateInterval: "number",
	atlas: { table: { resolution: "number", tileResolution: "number", strength: "number" } },
};

// 툰의 빛 반응.
const LIGHT_COLOR_USAGE_TABLE = { base: "amount", shade: "amount", highlight: "amount", rim: "amount", shadeRim: "amount", matcap: "amount", angelRing: "amount", outline: "amount" };
const TOON_TABLE = {
	shade: { table: { step: "number", feather: "number", color: "vector3", secondStep: "number", secondFeather: "number", secondColor: "vector3", isHalfLambert: "boolean" } },
	bandCount: "number",
	bandRamp: { table: { thresholds: "numbers", values: "numbers", isHalfLambert: "boolean" } },
	shadeRamp: { table: { positions: "numbers", colors: { list: "vector3" }, feathers: "numbers", isHalfLambert: "boolean" } },
	rampTexture: { table: { file: "file", isHalfLambert: "boolean", rowCount: "number", hasSpecularRows: "boolean", isFiltered: "boolean" } },
	specular: { table: { strength: "number", exponent: "number", feather: "number", color: "vector3" } },
	specularRamp: { table: { positions: "numbers", colors: { list: "vector3" }, feathers: "numbers" } },
	rimLight: { table: { color: "vector3", power: "number", feather: "number", lightMask: "number", lift: "number" } },
	shadeRimLight: { table: { color: "vector3", power: "number" } },
	rimShade: { table: { color: "vector3", strength: "number", border: "number", feather: "number", fresnelPower: "number", normalStrength: "number" } },
	backlight: { table: { color: "vector3", border: "number", feather: "number", directivity: "number", viewInfluence: "number", receivesShadow: "boolean", isBackfaceDisabled: "boolean" } },
	lightColorUsage: { table: LIGHT_COLOR_USAGE_TABLE }, isLightIntensityLimited: "boolean",
	isEnvironmentDiffuse: "boolean", isLightProbeDiffuse: "boolean", isLightmapDiffuse: "boolean",
	outlineColor: "vector4", outlineDistanceScale: { table: { referenceDistance: "number", minimumScale: "number", maximumScale: "number" } }, outlineFadeDistance: { table: { nearDistance: "number", farDistance: "number" } },
};

// 후처리. (PostProcessStack 의 생성 옵션과 세터)
const POST_PROCESS_TABLE = {
	isEnabled: "boolean", sampleCount: "number", useFloatColor: "boolean", depthBits: "number", useStencil: "boolean", resolutionScale: "number", isMultisampleDiscardedAfterResolve: "boolean",
	exposure: "number", toneMapping: { choice: ["aces", "neutral", "hable", "reinhard", "linear"] }, whitePoint: "number",
	bloom: { table: { isEnabled: "boolean", strength: "number", thresholdStart: "number", thresholdEnd: "number", isFloatColor: "boolean", levelCount: "number", threshold: "number", knee: "number", resolutionScale: "number", maximumIterationCount: "number" } },
	glare: { table: { isEnabled: "boolean", streakCount: "number", passCount: "number", attenuation: "number", strength: "number", rotation: "number" } },
	brightness: "number", litArea: { table: { center: "vector3", innerRadius: "number", outerRadius: "number" } },
	colorGrade: { table: { saturation: "number", contrast: "number", toneColor: "vector3", toneAmount: "number", hazeColor: "vector3", hazeAmount: "number" } },
	vignetteStrength: "number", colorLookup: { table: { file: "file", strength: "number", isBottomUp: "boolean" } }, fxaa: { table: { isEnabled: "boolean", sharpenStrength: "number" } },
	ambientOcclusion: { table: { isEnabled: "boolean", intensity: "number", radius: "number", resolutionScale: "number", directLightingStrength: "number", method: { choice: ["standard", "light"] }, color: "vector3", isMultiBounce: "boolean" } },
	capsuleOcclusion: { table: { capsules: { list: { table: { start: "vector3", end: "vector3", radius: "number" } } }, strength: "number", maximumDistance: "number" } },
	depthRim: { table: { isEnabled: "boolean", width: "number", threshold: "number", color: "vector3", strength: "number", lightDirectionAmount: "number", lightDirection: "vector3" } },
	subsurfaceScattering: { table: { isEnabled: "boolean", scatterWidth: "number", falloffColor: "vector3", strengthColor: "vector3" } },
	screenReflection: { table: { isEnabled: "boolean", resolutionScale: "number", maximumSteps: "number", thickness: "number", maximumDistance: "number", quantizeSteps: "number", edgeFade: "number", maximumRoughness: "number" } },
};

const SCREEN_OUTLINE_TABLE = {
	isEnabled: "boolean", color: "vector4", lineColors: { list: { table: { lineId: "number", color: "vector4" } } }, width: "number", unit: { choice: ["pixel", "world"] },
	crease: { table: { angle: "number", width: "number", opacity: "number" } }, focusDistance: "number", depthThreshold: "number", depthMargin: "number", resolutionScale: "number",
};
const HAIR_SHADOW_TABLE = {
	offset: "number", color: "vector3", strength: "number", softness: "number", resolutionScale: "number", lightDirection: "vector3", path: { choice: ["mesh", "screenSpace"] },
};

// 반사 프로브. (ReflectionProbe 의 값, faceFiles 를 주면 찍지 않고 그 그림으로 채운다)
const REFLECTION_PROBE_TABLE = {
	name: "string", parent: "string", position: "vector3", minimum: "vector3", maximum: "vector3", blendDistance: "number", priority: "number", intensity: "number", isBoxProjected: "boolean",
	projectionMinimum: "vector3", projectionMaximum: "vector3", nearDistance: "number", farDistance: "number", refresh: { choice: ["once", "manual", "continuous"] }, faceFiles: { list: "file" },
};

// 재질 상태. (MaterialBase, 모든 재질)
const STENCIL_TABLE = {
	reference: "number", compare: { choice: COMPARE_FUNCTION_LIST }, passOperation: { choice: STENCIL_OPERATION_LIST }, failOperation: { choice: STENCIL_OPERATION_LIST }, depthFailOperation: { choice: STENCIL_OPERATION_LIST },
	readMask: "number", writeMask: "number",
};
export const MATERIAL_STATE_TABLE = {
	renderQueue: "number", blendMode: { choice: BLEND_MODE_LIST }, cullMode: { choice: CULL_MODE_LIST }, depthTest: "boolean", depthWrite: "boolean", depthCompare: { choice: COMPARE_FUNCTION_LIST }, stencilState: { table: STENCIL_TABLE },
	alphaCutoff: "number", castsShadow: "boolean", receivesShadow: "boolean", receivesIndirect: { choice: ["auto", "hemisphere", "environment", "probe", "lightmap"] }, receivesFog: "boolean",
};

// 재질의 값. (LitMaterial, SkinMaterial, UnlitMaterial)
const LIT_MATERIAL_TABLE = {
	baseColorFactor: "vector3", opacity: "number", metallicFactor: "number", roughnessFactor: "number", emissiveFactor: "vector3", normalScale: "number", shadowExtinction: "number", subsurfaceFactor: "number",
	baseColorTexture: "texture", normalTexture: "texture", metallicRoughnessTexture: "texture", occlusionTexture: "texture", emissiveTexture: "texture", specularTexture: "texture", opacityTexture: "texture",
};
const SKIN_MATERIAL_TABLE = {
	...LIT_MATERIAL_TABLE,
	shading: { choice: ["skin", "eye", "hair", "occlusion", "fluid", "facialHair"] }, detailTexture: "texture", detailStrength: "number", detailTexelSize: "number", cavityStrength: "number", roughnessRange: "vector2",
	specularStrength: "number", sheenStrength: "number", subsurfaceAmount: "number", microTexture: "texture", microTiling: "number", microStrength: "number", irisColorTexture: "texture", irisNormalTexture: "texture",
	eyeParameters: { table: { irisRadius: "number", pupilRadius: "number", irisDepth: "number" } }, eyeClosure: "number",
	hairTangentTexture: "texture", hairSwayAmplitude: "number", hairSwayFrequency: "number", isHairFringeUsed: "boolean",
	hairParameters: { table: { specularShift: "vector2", specularPower: "vector2", specularIntensity: "vector3", rootShade: "number" } },
};
const UNLIT_MATERIAL_TABLE = { baseColorFactor: "vector3", opacity: "number", emissiveFactor: "vector3", baseColorTexture: "texture" };

// 그리기 꼴의 자주 쓰는 칸. (ToonRenderer.drawMesh 와 DrawQueue3D.addMesh 의 꼴, 물체의 drawOptions)
export const COMMON_DRAW_OPTION_TABLE = {
	castsShadow: "boolean", receivesShadow: "boolean", castsCharacterShadow: "boolean", receivesCharacterShadow: "boolean", shadowExtinction: "number",
	tintColor: "vector4", tintAmount: "number", alpha: "number", alphaCutoff: "number", isAlphaIgnored: "boolean", blendMode: { choice: BLEND_MODE_LIST }, cullMode: { choice: CULL_MODE_LIST }, renderQueue: "number",
	depthWrite: "boolean", depthCompare: { choice: COMPARE_FUNCTION_LIST }, stencilState: { table: STENCIL_TABLE }, isDepthPrepassed: "boolean", isCulled: "boolean", isDrawnAfterPostProcess: "boolean",
	lineId: "number", hasOutline: "boolean", hasScreenOutline: "boolean", hasCreaseLine: "boolean", depthRimStrength: "number", screenReflection: "number", isHairShadowCaster: "boolean", receivesHairShadow: "boolean",
	uvTransform: "vector4", normalScale: "number", boxProjectionScale: "number", colorScale: "number", glowScale: "number", emissiveColor: "vector3", emissiveIntensity: "number",
	softEdge: "number", shadeOffset: "number", specularScale: "number", rimScale: "number",
	dissolveMode: { choice: ["none", "mask", "uv", "position"] }, dissolveAmount: "number", dissolveFeather: "number", dissolveOrigin: "vector3", dissolveDirection: "vector3", dissolveNoiseStrength: "number", dissolveNoiseScale: "number",
	dissolveEdgeWidth: "number", dissolveColor: "vector3", dissolveEmission: "number",
	isFakeShadow: "boolean", fakeShadowDirection: "vector3", fakeShadowOffset: "number", fakeShadowColor: "vector3",
};

// 툰 재질의 값. (툰은 재질의 값을 그리기 꼴로 준다)
const TOON_MATERIAL_TABLE = {
	...COMMON_DRAW_OPTION_TABLE,
	baseColorTexture: "texture", emissiveTexture: "texture", normalTexture: "texture", maskTexture: "texture", controlTexture: "texture",
	decalTexture: "texture", decalColor: "numbers", decalEmission: "number", decalUvTransform: "vector4",
	minimumBrightness: "number", maximumBrightness: "number", shadeGradeStrength: "number", shadeColorTexture: "texture", shadeColorBlend: { choice: ["multiply", "replace"] },
	faceShadowTexture: "texture", faceForward: "vector3", faceRight: "vector3", faceShadowSoftness: "number",
	hairHighlightStrength: "number", hairHighlightColor: "vector3", hairHighlightExponent: "number", hairHighlightShift: "number", hairHighlightFeather: "number",
	hairHighlightSecondaryStrength: "number", hairHighlightSecondaryColor: "vector3", hairHighlightSecondaryExponent: "number", hairHighlightSecondaryShift: "number",
	hairTangentAxis: { choice: ["u", "v"] }, hairShiftTexture: "texture", hairShiftScale: "number", rampRow: "number", rampRowFromControl: "boolean", specularRampOffsetStrength: "number",
	vertexShadeOffsetChannel: { choice: ["x", "y", "z", "w"] }, vertexShadeOffsetScale: "number", vertexDiffuseChannel: { choice: ["x", "y", "z", "w"] }, vertexDiffuseStrength: "number",
	sunDirectionOverride: "vector3", sunDirectionSpace: { choice: ["object", "view", "world"] }, sunDirectionBlend: { choice: ["replace", "add"] },
	matcapTexture: "texture", matcapStrength: "number", matcapBlend: { choice: ["multiply", "add"] }, matcapBlur: "number", matcapUvScale: "number", matcapUvRotation: "number",
	isMatcapRollStabilized: "boolean", isMatcapMaskInverted: "boolean", matcapNormalTexture: "texture", matcapNormalScale: "number", matcapNormalUvTransform: "vector4",
	angelRingTexture: "texture", angelRingColor: "vector3", angelRingOffsetU: "number", angelRingOffsetV: "number", isAngelRingAlpha: "boolean",
	hatchingTexture: "texture", hatchingScale: "number", hatchingStrength: "number", hatchingLevels: "numbers", parallaxScale: "number", parallaxOffset: "number", isParallaxHeightFromControl: "boolean",
	emissionScroll: "vector2", emissionRotationSpeed: "number", isEmissionPingPong: "boolean", emissionColorShift: "vector3", emissionColorShiftSpeed: "number", emissionViewShift: "vector3", emissionViewShiftAmount: "number",
	outlineColor: "vector4", outlineWidthScale: "number", outlineOffsetZ: "number", outlineVertexDepthScale: "number", outlineWidthTexture: "texture", outlineColorTexture: "texture",
	outlineBaseColorBlend: "number", outlineBaseColorMode: { choice: ["multiply", "replace"] }, outlineBaseColorScale: "number",
};

// 색이 아니라 자료인 텍스처의 칸. (선형 색 공간에서도 풀지 않고 올린다, createTexture 의 isColorData false)
const DATA_TEXTURE_NAME_SET = new System.Set([
	"normalTexture", "metallicRoughnessTexture", "occlusionTexture", "opacityTexture", "specularTexture", "detailTexture", "microTexture", "irisNormalTexture", "hairTangentTexture",
	"maskTexture", "controlTexture", "faceShadowTexture", "hairShiftTexture", "matcapNormalTexture", "hatchingTexture", "outlineWidthTexture",
]);

export const MATERIAL_TYPE_LIST = System.Object.freeze(["lit", "toon", "unlit", "skin"]);
export const MATERIAL_TABLE_BY_TYPE = System.Object.freeze({
	lit: LIT_MATERIAL_TABLE,
	toon: TOON_MATERIAL_TABLE,
	unlit: UNLIT_MATERIAL_TABLE,
	skin: SKIN_MATERIAL_TABLE,
});
const MATERIAL_HEAD_TABLE = { name: "string", type: { choice: MATERIAL_TYPE_LIST }, isMaterialFollowed: "boolean" };

// 기본 도형. (만드는 함수의 인자 이름, 적지 않은 칸은 표의 처음 값)
export const MESH_PARAMETER_TABLE = System.Object.freeze({
	box: { width: 1, height: 1, depth: 1 },
	roundedBox: { width: 1, height: 1, depth: 1, segments: 4, radius: 0.1 },
	sphere: { radius: 0.5, widthSegments: 48, heightSegments: 32 },
	cylinder: { radiusTop: 0.5, radiusBottom: 0.5, height: 1, radialSegments: 48 },
	capsule: { radius: 0.25, length: 0.5, capSegments: 12, radialSegments: 32 },
	torus: { radius: 0.4, tube: 0.1, radialSegments: 20, tubularSegments: 48 },
	plane: { width: 1, depth: 1 },
	wedge: { width: 1, height: 1, depth: 1 },
	prism: { width: 1, height: 1, depth: 1 },
	pyramid: { width: 1, height: 1, depth: 1 },
	stairs: { width: 1, height: 1, depth: 1, stepCount: 5 },
	doorway: { width: 2, height: 2.5, depth: 0.2, openingWidth: 1, openingHeight: 2, openingBottom: 0, archHeight: 0, archSegments: 12 },
});
const MESH_TABLE = {
	type: { choice: System.Object.keys(MESH_PARAMETER_TABLE) }, width: "number", height: "number", depth: "number", radius: "number", segments: "number", widthSegments: "number", heightSegments: "number",
	radiusTop: "number", radiusBottom: "number", radialSegments: "number", length: "number", capSegments: "number", tube: "number", tubularSegments: "number", outlineWidth: "number",
	stepCount: "number", openingWidth: "number", openingHeight: "number", openingBottom: "number", archHeight: "number", archSegments: "number",
};
const MAP_MESH_TYPE_LIST = ["wedge", "prism", "pyramid", "stairs", "doorway"]; // 값의 범위까지 살피는 도형.

// 지형. (Terrain3D, 높이와 레이어 무게는 file 의 TerrainData 이고 레이어의 값과 그림은 여기 적는다)
const TERRAIN_LAYER_TABLE = {
	name: "string", tileSize: "number", color: "vector3", roughness: "number", metallic: "number", normalScale: "number",
	baseColorTexture: "file", heightTexture: "file", normalTexture: "file", occlusionRoughnessTexture: "file",
};
const TERRAIN_TABLE = {
	file: "file", layers: { list: { table: TERRAIN_LAYER_TABLE } }, materialType: { choice: ["lit", "toon"] }, isTriplanar: "boolean", triplanarSharpness: "number", isHeightBlended: "boolean", heightTransition: "number",
	textureSize: "number", anisotropy: "number", pixelError: "number", patchSize: "number",
};

// 지형 레이어의 그림 칸. (파일 경로)
export const TERRAIN_LAYER_TEXTURE_NAME_LIST = System.Object.freeze(["baseColorTexture", "heightTexture", "normalTexture", "occlusionRoughnessTexture"]);

// 뿌리기. (심은 것과 종류의 심는 값, 단계의 거리는 file 에 있고, 여기는 종류마다 그릴 것과 바람을 적는다)
const FOLIAGE_MESH_TABLE = {
	type: { choice: ["grassTuft", "crossPlane"] }, height: "number", groundNormal: "number", segmentCount: "number",
	bladeCount: "number", bladeWidth: "number", radius: "number", bend: "number", rootColor: "string", tipColor: "string", seed: "number",
	width: "number", planeCount: "number", color: "string",
};
const FOLIAGE_LEVEL_TABLE = { model: "file", mesh: { table: FOLIAGE_MESH_TABLE }, material: "string" };
const FOLIAGE_TABLE = {
	file: "file", surface: "string", wind: { table: { direction: "number", strength: "number", speed: "number" } }, types: { list: { table: { levels: { list: { table: FOLIAGE_LEVEL_TABLE } } } } },
};

// 물체에 단 점광이나 스포트라이트. (자리는 물체의 자리, 스포트라이트는 물체의 -Z 쪽을 비춘다, glTF 의 KHR_lights_punctual 과 같은 뜻)
const OBJECT_LIGHT_TABLE = {
	type: { choice: ["point", "spot"] }, color: "vector3", intensity: "number", range: "number", decay: "number", rangeExponent: "number", wrap: "number",
	innerConeAngle: "number", outerConeAngle: "number", bakeMode: { choice: BAKE_MODE_LIST }, castsShadow: "boolean", shadowNear: "number",
};
// 충돌 모양. (유니티의 Collider 자리, 적은 물체만 충돌을 만든다. 종류의 이름은 ShapeType3D 와 같고 none 은 값을 둔 채 끈다)
const COLLIDER_TYPE_LIST = ["box", "sphere", "capsule", "convexHull", "triangleMesh", "heightField", "none"];
const COLLIDER_TABLE = {
	type: { choice: COLLIDER_TYPE_LIST }, center: "vector3", size: "vector3", radius: "number", height: "number", axis: { choice: ["x", "y", "z"] }, maximumVertices: "number", isDoubleSided: "boolean",
	friction: "number", restitution: "number", categoryBits: "number", maskBits: "number", groupIndex: "number", isSensor: "boolean",
};
// 심은 것의 충돌 모양. (종류마다 하나, 뿌리에서 선 상자나 공이나 캡슐)
const FOLIAGE_COLLIDER_TABLE = {
	type: { choice: ["box", "sphere", "capsule", "none"] }, center: "vector3", size: "vector3", radius: "number", height: "number",
	friction: "number", restitution: "number", categoryBits: "number", maskBits: "number", groupIndex: "number", isSensor: "boolean",
};
FOLIAGE_TABLE.types.list.table.collider = { table: FOLIAGE_COLLIDER_TABLE };

// 길 찾기. (물체마다의 구역과 빼기, 구역 상자, 씬의 굽는 설정)
const OBJECT_NAVIGATION_TABLE = { area: "number", isIgnored: "boolean" };
const NAVIGATION_VOLUME_TABLE = { center: "vector3", size: "vector3", area: "number" };
const NAVIGATION_TABLE = {
	file: "file", sourceHash: "string",
	agentRadius: "number", agentHeight: "number", stepHeight: "number", slopeLimit: "number", cellSize: "number", tileSize: "number",
	minimumRegionArea: "number", edgeMaximumError: "number", detailSampleDistance: "number", detailMaximumError: "number",
	areas: { list: { table: { index: "number", name: "string", cost: "number", isBlocked: "boolean" } } },
};
// 라이트맵 굽기. (물체마다의 칸, 씬의 굽는 설정, 설정의 이름은 LightBakeScene.setSettings 와 setLightProbes 와 같다)
const OBJECT_LIGHT_BAKING_TABLE = { isStatic: "boolean", lightmapScale: "number", receivesLightmap: "boolean", stitchesLightmapSeams: "boolean" };
const LIGHT_BAKING_TABLE = {
	texelsPerUnit: "number", maximumSize: "number", padding: "number", sampleCount: "number", bounceCount: "number", seed: "number", isDenoised: "boolean", isDirectional: "boolean", probeSampleCount: "number",
	sunAngularRadius: "number", pointLightRadius: "number", lightProbes: { table: { minimum: "vector3", maximum: "vector3", spacing: "number", blockedThreshold: "number" } },
};
const NAVIGATION_AREA_COUNT = 64; // NAVIGATION3D_MAXIMUM_AREAS 와 같다. (이 층은 길 찾기를 모른다)

export const STREAMING_UNLOAD_RATIO = 1.25; // 내려놓는 거리를 적지 않았을 때 읽는 거리의 배. (경계에서 오가며 거듭 읽지 않게)
// 나눠 읽기. (프리팹을 놓은 물체를 가까울 때만 읽는 거리와 구역 상자, 상자는 물체의 좌표이고 적지 않으면 물체의 자리)
const STREAMING_TABLE = { loadDistance: "number", unloadDistance: "number", center: "vector3", size: "vector3" };

// 물체.
const OBJECT_TABLE = {
	name: "string", parent: "string", position: "vector3", rotation: "vector4", scale: "vector3", isVisible: "boolean", isSlot: "boolean",
	tag: "string", userData: "record", prefab: "file", streaming: { table: STREAMING_TABLE },
	terrain: { table: TERRAIN_TABLE }, foliage: { table: FOLIAGE_TABLE },
	model: "file", isMtoonFollowed: "boolean", mesh: { table: MESH_TABLE }, fit: { table: { size: "number", axis: { choice: ["largest", "height"] } } },
	material: "string", drawableMaterials: { list: { table: { drawable: "drawable", material: "string", isVisible: "boolean" } } },
	animation: { table: { clip: "string", time: "number", timeScale: "number", isPlaying: "boolean", isLoop: "boolean" } }, morphWeights: "weights", lightmapName: "string", lightmapNames: "names", lightBaking: { table: OBJECT_LIGHT_BAKING_TABLE }, drawOptions: { table: COMMON_DRAW_OPTION_TABLE },
	light: { table: OBJECT_LIGHT_TABLE },
	collider: { table: COLLIDER_TABLE }, navigation: { table: OBJECT_NAVIGATION_TABLE }, navigationVolume: { table: NAVIGATION_VOLUME_TABLE },
};

// 맨 위. (materials 는 type 마다 표가 달라 따로 살핀다)
export const SCENE_TABLE = {
	kind: "string", version: "number", name: "string", colorSpace: { choice: COLOR_SPACE_LIST }, activeCamera: "string", cameras: { list: { table: CAMERA_TABLE } },
	light: { table: LIGHT_TABLE }, environment: { table: ENVIRONMENT_TABLE }, fog: { table: FOG_TABLE }, shadow: { table: SHADOW_TABLE }, toon: { table: TOON_TABLE },
	postProcess: { table: POST_PROCESS_TABLE }, screenOutline: { table: SCREEN_OUTLINE_TABLE }, hairShadow: { table: HAIR_SHADOW_TABLE },
	lightmap: "file", lightProbes: "file", reflectionProbes: { list: { table: REFLECTION_PROBE_TABLE } },
	materials: { list: "material" }, objects: { list: { table: OBJECT_TABLE } },
	navigation: { table: NAVIGATION_TABLE }, lightBaking: { table: LIGHT_BAKING_TABLE },
};

// 프리팹을 놓은 물체가 함께 적지 못하는 칸. (안의 물체는 원본 파일이 정한다)
const PREFAB_EXCLUDED_NAME_LIST = ["terrain", "foliage", "model", "isMtoonFollowed", "mesh", "fit", "material", "drawableMaterials", "animation", "morphWeights", "drawOptions", "isSlot", "light"];

// 지형인 물체가 함께 적지 못하는 칸. (모양과 재질은 terrain 이 정한다)
const TERRAIN_EXCLUDED_NAME_LIST = ["foliage", "model", "isMtoonFollowed", "mesh", "fit", "material", "drawableMaterials", "animation", "morphWeights", "isSlot", "light"];

// 뿌리기인 물체가 함께 적지 못하는 칸. (모양과 재질은 foliage 가 정한다)
const FOLIAGE_EXCLUDED_NAME_LIST = ["model", "isMtoonFollowed", "mesh", "fit", "material", "drawableMaterials", "animation", "morphWeights", "isSlot", "light"];

const TEXTURE_TABLE = { file: "file", isMipmapped: "boolean", isRepeated: "boolean", isFiltered: "boolean", anisotropy: "number" };
const VECTOR_LENGTH_TABLE = { vector2: 2, vector3: 3, vector4: 4 };

// 칸의 바란 꼴 가운데 이름이 없는 것.
const NUMBER_EXPECTED = createExpectation("numberExpected", "수");
const BOOLEAN_EXPECTED = createExpectation("booleanExpected", "true 나 false");
const TEXT_EXPECTED = createExpectation("textExpected", "글");
const AMOUNT_EXPECTED = createExpectation("amountExpected", "0 ~ 1 의 수나 true, false");
const DRAWABLE_EXPECTED = createExpectation("drawableExpected", "드로어블의 이름이나 번호");
const ARRAY_EXPECTED = createExpectation("arrayExpected", "배열");
const OBJECT_EXPECTED = createExpectation("objectExpected", "객체");
const NUMBER_ARRAY_EXPECTED = createExpectation("numberArrayExpected", "수의 배열");
const WEIGHTS_EXPECTED = createExpectation("weightsExpected", "이름마다 수인 객체");
const NAMES_EXPECTED = createExpectation("namesExpected", "이름마다 글인 객체");
const TEXTURE_EXPECTED = createExpectation("textureExpected", "그림 파일의 경로나 { file, isRepeated, isMipmapped, isFiltered, anisotropy }");
const POSITIVE_NUMBER_EXPECTED = createExpectation("positiveNumberExpected", "0 보다 큰 수");
const POSITIVE_VECTOR_EXPECTED = createExpectation("positiveVectorExpected", "0 보다 큰 수 3 개의 배열", [3]);
const COLOR_EXPECTED = createExpectation("colorExpected", "\"#rrggbb\" 꼴의 글");
const FOLIAGE_COLLIDER_EXPECTED = createExpectation("foliageColliderExpected", "size 를 적은 box, radius 를 적은 sphere, radius 와 height 를 적은 capsule, none 가운데 하나");
const FOLIAGE_LEVEL_EXPECTED = createExpectation("foliageLevelExpected", "model 이나 mesh 하나를 적은 객체");


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 색이 아니라 자료인 텍스처의 칸인지.
//==============================================================================
/**
 * @param { string } name - 재질 칸의 이름.
 * @returns { boolean } 자료면 true.
 */
export function isDataTextureName(name) {
	return DATA_TEXTURE_NAME_SET.has(name);
}

//==============================================================================
// 유한한 수인지.
//==============================================================================
function isNumber(value) {
	return typeof value === "number" && System.Number.isFinite(value);
}

//==============================================================================
// 열쇠와 값의 객체인지. (배열과 null 이 아닌 것)
//==============================================================================
function isRecord(value) {
	return typeof value === "object" && value !== null && !System.Array.isArray(value);
}

//==============================================================================
// 칸의 바란 꼴. (코드, 글, 이름들, SceneError3D 의 코드 목록)
//==============================================================================
function createExpectation(code, text, nameList = []) {
	return { code: code, text: text, nameList: nameList };
}

const expectFile = (text) => createExpectation("fileExpected", text);
const expectVector = (length) => createExpectation("vectorExpected", `수 ${length} 개의 배열`, [length]);
const expectChoice = (choiceList) => createExpectation("choiceExpected", choiceList.map((choice) => `"${choice}"`).join(", ") + " 가운데 하나", choiceList);
const expectMinimum = (minimum) => createExpectation("minimumNumberExpected", `${minimum} 이상의 수`, [minimum]);
const expectRange = (minimum, maximum, unitText = "수") => createExpectation("numberRangeExpected", `${minimum} ~ ${maximum} 의 ${unitText}`, [minimum, maximum]);
const expectInteger = (minimum, maximum, text = `${minimum} ~ ${maximum} 의 정수`) => createExpectation("integerRangeExpected", text, [minimum, maximum]);
const expectCount = (itemText, maximum) => createExpectation("itemCountExpected", `${itemText} ${maximum} 개까지의 배열`, [maximum]);

//==============================================================================
// 틀린 칸 알리기. (자리와 바란 꼴을 적어 던진다)
//==============================================================================
function throwInvalid(path, expectation) {
	throw new SceneError3D(expectation.code, `Scene3D: ${path} 은(는) ${expectation.text} 이어야 한다.`, { nameList: expectation.nameList, pathList: [path] });
}

//==============================================================================
// 값 하나 살피기. (null 과 undefined 는 적지 않은 것이라 통과한다)
//==============================================================================
/**
 * @param { any } value - 살필 값.
 * @param { string | object } type - 꼴. (표의 값: 이름이나 { choice }, { table }, { list })
 * @param { string } path - 알림 글에 쓸 자리.
 */
export function checkSceneValue(value, type, path) {
	if (value === null || value === undefined) {
		return;
	}
	if (typeof type === "object") {
		if (type.choice !== undefined) {
			if (!type.choice.includes(value)) {
				throwInvalid(path, expectChoice(type.choice));
			}
			return;
		}
		if (type.list !== undefined) {
			if (!System.Array.isArray(value)) {
				throwInvalid(path, ARRAY_EXPECTED);
			}
			value.forEach((item, index) => checkSceneValue(item, type.list, `${path}[${index}]`));
			return;
		}
		if (!isRecord(value)) {
			throwInvalid(path, OBJECT_EXPECTED);
		}
		checkSceneRecord(value, type.table, path);
		return;
	}
	switch (type) {
		case "number": {
			if (!isNumber(value)) {
				throwInvalid(path, NUMBER_EXPECTED);
			}
			return;
		}
		case "boolean": {
			if (typeof value !== "boolean") {
				throwInvalid(path, BOOLEAN_EXPECTED);
			}
			return;
		}
		case "string": {
			if (typeof value !== "string") {
				throwInvalid(path, TEXT_EXPECTED);
			}
			return;
		}
		case "file": {
			if (typeof value !== "string" || value === "") {
				throwInvalid(path, expectFile("씬 파일에서 본 파일 경로"));
			}
			return;
		}
		case "amount": {
			if (!isNumber(value) && typeof value !== "boolean") {
				throwInvalid(path, AMOUNT_EXPECTED);
			}
			return;
		}
		case "drawable": {
			if (typeof value !== "string" && !(isNumber(value) && value >= 0 && System.Number.isInteger(value))) {
				throwInvalid(path, DRAWABLE_EXPECTED);
			}
			return;
		}
		case "numbers": {
			if (!System.Array.isArray(value) || !value.every(isNumber)) {
				throwInvalid(path, NUMBER_ARRAY_EXPECTED);
			}
			return;
		}
		case "weights": {
			if (!isRecord(value) || !System.Object.values(value).every(isNumber)) {
				throwInvalid(path, WEIGHTS_EXPECTED);
			}
			return;
		}
		case "names": {
			if (!isRecord(value) || !System.Object.values(value).every((name) => typeof name === "string")) {
				throwInvalid(path, NAMES_EXPECTED);
			}
			return;
		}
		case "record": {
			// 게임의 값이라 안은 살피지 않는다. (glTF 의 extras 와 같은 뜻)
			if (!isRecord(value)) {
				throwInvalid(path, OBJECT_EXPECTED);
			}
			return;
		}
		case "texture": {
			if (isRecord(value)) {
				checkSceneRecord(value, TEXTURE_TABLE, path);
				if (typeof value.file === "string") {
					return;
				}
			}
			else if (typeof value === "string" && value !== "") {
				return;
			}
			throwInvalid(path, TEXTURE_EXPECTED);
			return;
		}
		case "material": {
			checkSceneMaterial(value, path);
			return;
		}
		default: {
			const length = VECTOR_LENGTH_TABLE[type];
			if (!System.Array.isArray(value) || value.length !== length || !value.every(isNumber)) {
				throwInvalid(path, expectVector(length));
			}
		}
	}
}

//==============================================================================
// 객체의 아는 칸 살피기. (모르는 칸은 지나친다)
//==============================================================================
/**
 * @param { object } record - 살필 객체.
 * @param { object } table - 칸 이름 → 꼴.
 * @param { string } path - 알림 글에 쓸 자리.
 */
export function checkSceneRecord(record, table, path) {
	for (const name of System.Object.keys(record)) {
		if (System.Object.prototype.hasOwnProperty.call(table, name)) {
			checkSceneValue(record[name], table[name], path === "" ? name : `${path}.${name}`);
		}
	}
}

//==============================================================================
// 재질 하나 살피기. (type 마다 아는 칸이 다르다)
//==============================================================================
/**
 * @param { any } material - 재질.
 * @param { string } path - 알림 글에 쓸 자리.
 */
export function checkSceneMaterial(material, path) {
	if (!isRecord(material)) {
		throwInvalid(path, OBJECT_EXPECTED);
	}
	checkSceneRecord(material, MATERIAL_HEAD_TABLE, path);
	checkSceneRecord(material, MATERIAL_STATE_TABLE, path);
	checkSceneRecord(material, MATERIAL_TABLE_BY_TYPE[readMaterialType(material)], path);
}

//==============================================================================
// 재질의 셰이딩 모형 읽기. (적지 않으면 lit)
//==============================================================================
/**
 * @param { object } material - 재질.
 * @returns { string } "lit", "toon", "unlit", "skin".
 */
export function readMaterialType(material) {
	return typeof material.type === "string" ? material.type : "lit";
}

//==============================================================================
// 물체 하나 살피기.
//==============================================================================
/**
 * @param { object } object - 물체.
 * @param { string } path - 알림 글에 쓸 자리.
 */
export function checkSceneObject(object, path) {
	checkSceneValue(object, { table: OBJECT_TABLE }, path);
	if (typeof object.model === "string" && isRecord(object.mesh)) {
		throw new SceneError3D("meshWithModel", `Scene3D: ${path} 에 model 과 mesh 가 같이 있다. 하나만 적는다.`, { pathList: [path] });
	}
	checkSceneMesh(object, path);
	const excludedName = typeof object.prefab === "string" ? PREFAB_EXCLUDED_NAME_LIST.find((name) => object[name] !== undefined && object[name] !== null) : undefined;
	if (excludedName !== undefined) {
		throw new SceneError3D("excludedWithPrefab", `Scene3D: ${path} 에 prefab 과 ${excludedName} 이(가) 같이 있다. 프리팹을 놓은 물체에는 자리와 보임, tag, userData 만 적는다.`, { nameList: [excludedName], pathList: [path] });
	}
	checkSceneStreaming(object, path);
	if (isRecord(object.terrain)) {
		checkSceneTerrain(object, path);
	}
	if (isRecord(object.foliage)) {
		checkSceneFoliage(object, path);
	}
	checkSceneCollider(object, path);
	checkSceneObjectNavigation(object, path);
	if (isRecord(object.lightBaking)) {
		checkRange(object.lightBaking, "lightmapScale", `${path}.lightBaking`, (value) => value > 0, POSITIVE_NUMBER_EXPECTED);
	}
}

//==============================================================================
// 나눠 읽기 칸 살피기. (프리팹을 놓은 물체에만, 내려놓는 거리는 읽는 거리보다 짧을 수 없다)
//==============================================================================
function checkSceneStreaming(object, path) {
	const streaming = object.streaming;
	if (!isRecord(streaming)) {
		return;
	}
	const streamingPath = `${path}.streaming`;
	if (typeof object.prefab !== "string") {
		throw new SceneError3D("streamingWithoutPrefab", `Scene3D: ${streamingPath} 은(는) prefab 이 있는 물체에만 적는다.`, { pathList: [streamingPath] });
	}
	if (!isNumber(streaming.loadDistance)) {
		throwInvalid(`${streamingPath}.loadDistance`, expectMinimum(0));
	}
	checkRange(streaming, "loadDistance", streamingPath, (value) => value >= 0, expectMinimum(0));
	checkRange(streaming, "unloadDistance", streamingPath, (value) => value >= streaming.loadDistance, expectMinimum(streaming.loadDistance));
	checkRange(streaming, "size", streamingPath, (value) => value.every((length) => length > 0), POSITIVE_VECTOR_EXPECTED);
}

//==============================================================================
// 맵용 도형의 값 살피기. (크기와 단과 마디의 수)
//==============================================================================
function checkSceneMesh(object, path) {
	const mesh = object.mesh;
	if (!isRecord(mesh) || !MAP_MESH_TYPE_LIST.includes(mesh.type)) {
		return;
	}
	const meshPath = `${path}.mesh`;
	for (const name of ["width", "height", "depth", "openingWidth", "openingHeight"]) {
		checkRange(mesh, name, meshPath, (value) => value > 0, POSITIVE_NUMBER_EXPECTED);
	}
	for (const name of ["openingBottom", "archHeight"]) {
		checkRange(mesh, name, meshPath, (value) => value >= 0, expectMinimum(0));
	}
	checkRange(mesh, "stepCount", meshPath, (value) => System.Number.isInteger(value) && value >= 1 && value <= 256, expectInteger(1, 256));
	checkRange(mesh, "archSegments", meshPath, (value) => System.Number.isInteger(value) && value >= 1 && value <= 64, expectInteger(1, 64));
}

//==============================================================================
// 물체의 충돌 칸 살피기. (모양이 되는 물체인지, 값의 범위)
//==============================================================================
function checkSceneCollider(object, path) {
	const collider = object.collider;
	if (!isRecord(collider)) {
		return;
	}
	const colliderPath = `${path}.collider`;
	const type = typeof collider.type === "string" ? collider.type : "";
	const fail = (code, reason) => {
		throw new SceneError3D(code, `Scene3D: ${colliderPath} 을(를) 쓸 수 없다. ${reason}`, { pathList: [colliderPath] });
	};
	checkColliderValues(collider, colliderPath);
	checkRange(collider, "maximumVertices", colliderPath, (value) => System.Number.isInteger(value) && value >= 4 && value <= 64, expectInteger(4, 64));
	if (type === "none") {
		return;
	}
	if (typeof object.prefab === "string") {
		fail("colliderOnPrefab", "프리팹을 놓은 물체에는 type 이 none 인 것(안의 충돌을 모두 끄기)만 적는다. 모양은 원본 파일이 정한다.");
	}
	if (isRecord(object.foliage)) {
		fail("colliderOnFoliage", "뿌리기의 충돌은 foliage.types 의 종류마다 collider 로 적는다.");
	}
	if (isRecord(object.terrain)) {
		if (type !== "" && type !== "heightField") {
			fail("colliderOnTerrain", "지형의 충돌은 heightField 뿐이다.");
		}
		return;
	}
	if (type === "heightField") {
		fail("heightFieldWithoutTerrain", "heightField 는 terrain 이 있는 물체에만 적는다.");
	}
	if (typeof object.model === "string" || isRecord(object.mesh) || object.isSlot === true) {
		return;
	}
	// 모형도 도형도 없는 물체. (모양을 잴 것이 없어 크기를 모두 적어야 한다)
	const isSized = (type === "box" && System.Array.isArray(collider.size)) || (type === "sphere" && isNumber(collider.radius)) || (type === "capsule" && isNumber(collider.radius) && isNumber(collider.height));
	if (!isSized) {
		fail("colliderSizeMissing", "모형도 도형도 없는 물체에는 size 를 적은 box, radius 를 적은 sphere, radius 와 height 를 적은 capsule 만 된다.");
	}
}

//==============================================================================
// 충돌 칸의 값의 범위 살피기. (물체와 심은 것이 같이 쓴다)
//==============================================================================
function checkColliderValues(collider, path) {
	const isBits = (value) => System.Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
	checkRange(collider, "size", path, (value) => value.every((length) => length > 0), POSITIVE_VECTOR_EXPECTED);
	checkRange(collider, "radius", path, (value) => value > 0, POSITIVE_NUMBER_EXPECTED);
	checkRange(collider, "height", path, (value) => value > 0, POSITIVE_NUMBER_EXPECTED);
	checkRange(collider, "friction", path, (value) => value >= 0, expectMinimum(0));
	checkRange(collider, "restitution", path, (value) => value >= 0, expectMinimum(0));
	checkRange(collider, "categoryBits", path, isBits, expectInteger(0, 4294967295));
	checkRange(collider, "maskBits", path, isBits, expectInteger(0, 4294967295));
	checkRange(collider, "groupIndex", path, (value) => System.Number.isInteger(value) && value >= -0x80000000 && value <= 0x7fffffff, expectInteger(-0x80000000, 0x7fffffff, "32 비트 정수"));
}

//==============================================================================
// 심은 것의 충돌 칸 살피기. (뿌리기의 그림은 잎까지 커서 크기를 저절로 재지 않는다)
//==============================================================================
function checkFoliageCollider(collider, path) {
	const type = typeof collider.type === "string" ? collider.type : "";
	checkColliderValues(collider, path);
	const isSized = type === "none" || (type === "box" && System.Array.isArray(collider.size)) || (type === "sphere" && isNumber(collider.radius)) || (type === "capsule" && isNumber(collider.radius) && isNumber(collider.height));
	if (!isSized) {
		throwInvalid(path, FOLIAGE_COLLIDER_EXPECTED);
	}
}

//==============================================================================
// 물체의 길 찾기 칸 살피기. (구역과 구역 상자)
//==============================================================================
function checkSceneObjectNavigation(object, path) {
	const isArea = (value) => System.Number.isInteger(value) && value >= 0 && value < NAVIGATION_AREA_COUNT;
	const areaExpectation = expectInteger(0, NAVIGATION_AREA_COUNT - 1);
	if (isRecord(object.navigation)) {
		checkRange(object.navigation, "area", `${path}.navigation`, isArea, areaExpectation);
	}
	if (isRecord(object.navigationVolume)) {
		const volumePath = `${path}.navigationVolume`;
		if (!System.Array.isArray(object.navigationVolume.size)) {
			throwInvalid(`${volumePath}.size`, POSITIVE_VECTOR_EXPECTED);
		}
		checkRange(object.navigationVolume, "size", volumePath, (value) => value.every((length) => length > 0), POSITIVE_VECTOR_EXPECTED);
		checkRange(object.navigationVolume, "area", volumePath, isArea, areaExpectation);
	}
}

//==============================================================================
// 씬의 길 찾기 칸 살피기. (굽는 설정의 범위, 구역의 번호와 비용)
//==============================================================================
/**
 * @param { any } navigation - 맨 위의 navigation. (적지 않았으면 undefined)
 */
export function checkSceneNavigation(navigation) {
	checkSceneValue(navigation, SCENE_TABLE.navigation, "navigation");
	if (!isRecord(navigation)) {
		return;
	}
	for (const name of ["agentHeight", "cellSize"]) {
		checkRange(navigation, name, "navigation", (value) => value > 0, POSITIVE_NUMBER_EXPECTED);
	}
	for (const name of ["agentRadius", "stepHeight", "minimumRegionArea", "edgeMaximumError", "detailSampleDistance", "detailMaximumError"]) {
		checkRange(navigation, name, "navigation", (value) => value >= 0, expectMinimum(0));
	}
	checkRange(navigation, "slopeLimit", "navigation", (value) => value >= 0 && value <= System.Math.PI / 2, expectRange(0, System.Math.PI / 2, "라디안"));
	checkRange(navigation, "tileSize", "navigation", (value) => System.Number.isInteger(value) && value >= 16 && value <= 256, expectInteger(16, 256));
	const indexSet = new System.Set();
	(System.Array.isArray(navigation.areas) ? navigation.areas : []).forEach((area, position) => {
		const areaPath = `navigation.areas[${position}]`;
		if (!isRecord(area) || !System.Number.isInteger(area.index) || area.index < 1 || area.index >= NAVIGATION_AREA_COUNT) {
			throwInvalid(`${areaPath}.index`, expectInteger(1, NAVIGATION_AREA_COUNT - 1));
		}
		if (indexSet.has(area.index)) {
			throw new SceneError3D("areaRepeated", `Scene3D: navigation.areas 에 구역 ${area.index} 이(가) 겹친다.`, { nameList: [area.index], pathList: ["navigation.areas"] });
		}
		indexSet.add(area.index);
		checkRange(area, "cost", areaPath, (value) => value > 0, POSITIVE_NUMBER_EXPECTED);
	});
}

//==============================================================================
// 라이트맵 굽기의 값 살피기.
//==============================================================================
/**
 * @param { object | null | undefined } lightBaking - 씬 파일의 lightBaking.
 */
export function checkSceneLightBaking(lightBaking) {
	checkSceneValue(lightBaking, SCENE_TABLE.lightBaking, "lightBaking");
	if (!isRecord(lightBaking)) {
		return;
	}
	checkRange(lightBaking, "texelsPerUnit", "lightBaking", (value) => value > 0, POSITIVE_NUMBER_EXPECTED);
	for (const [name, minimum, maximum] of [["maximumSize", 16, 8192], ["padding", 0, 64], ["sampleCount", 1, 65536], ["bounceCount", 0, 64], ["seed", 0, 4294967295], ["probeSampleCount", 1, 1048576]]) {
		checkRange(lightBaking, name, "lightBaking", (value) => System.Number.isInteger(value) && value >= minimum && value <= maximum, expectInteger(minimum, maximum));
	}
	for (const name of ["sunAngularRadius", "pointLightRadius"]) {
		checkRange(lightBaking, name, "lightBaking", (value) => value >= 0, expectMinimum(0));
	}
	const lightProbes = lightBaking.lightProbes;
	if (isRecord(lightProbes)) {
		for (const name of ["minimum", "maximum"]) {
			if (!System.Array.isArray(lightProbes[name])) {
				throwInvalid(`lightBaking.lightProbes.${name}`, expectVector(3));
			}
		}
		if (!isNumber(lightProbes.spacing) || !(lightProbes.spacing > 0)) {
			throwInvalid("lightBaking.lightProbes.spacing", POSITIVE_NUMBER_EXPECTED);
		}
	}
}

//==============================================================================
// 지형인 물체 살피기. (파일, 레이어 수, 값의 범위, 돌리거나 늘리지 않는 것)
//==============================================================================
function checkSceneTerrain(object, path) {
	const terrain = object.terrain;
	const terrainPath = `${path}.terrain`;
	const excludedName = TERRAIN_EXCLUDED_NAME_LIST.find((name) => object[name] !== undefined && object[name] !== null);
	if (excludedName !== undefined) {
		throw new SceneError3D("excludedWithTerrain", `Scene3D: ${path} 에 terrain 과 ${excludedName} 이(가) 같이 있다. 지형의 모양과 재질은 terrain 에만 적는다.`, { nameList: [excludedName], pathList: [path] });
	}
	if (typeof terrain.file !== "string") {
		throwInvalid(`${terrainPath}.file`, expectFile("지형 자료 파일의 경로"));
	}
	checkSceneUpright(object, path, "terrain", "지형은", "크기는 지형 자료의 가로와 세로로 정한다");
	const isUnit = (value) => value >= 0 && value <= 1;
	checkRange(terrain, "layers", terrainPath, (value) => value.length <= TERRAIN_MAXIMUM_LAYERS, expectCount("레이어", TERRAIN_MAXIMUM_LAYERS));
	checkRange(terrain, "textureSize", terrainPath, (value) => System.Number.isInteger(value) && value >= 1 && value <= 4096, expectInteger(1, 4096));
	checkRange(terrain, "patchSize", terrainPath, (value) => value >= 1, expectMinimum(1));
	checkRange(terrain, "anisotropy", terrainPath, (value) => value >= 1, expectMinimum(1));
	checkRange(terrain, "pixelError", terrainPath, (value) => value >= 0, expectMinimum(0));
	checkRange(terrain, "heightTransition", terrainPath, isUnit, expectRange(0, 1));
	checkRange(terrain, "triplanarSharpness", terrainPath, (value) => value >= 1 && value <= 16, expectRange(1, 16));
	readTerrainLayers(terrain).forEach((layer, index) => {
		const layerPath = `${terrainPath}.layers[${index}]`;
		if (!isRecord(layer)) {
			throwInvalid(layerPath, OBJECT_EXPECTED);
		}
		checkRange(layer, "tileSize", layerPath, (value) => value > 0, POSITIVE_NUMBER_EXPECTED);
		checkRange(layer, "roughness", layerPath, isUnit, expectRange(0, 1));
		checkRange(layer, "metallic", layerPath, isUnit, expectRange(0, 1));
	});
}

//==============================================================================
// 옮기기만 하는 물체의 돌림과 크기 살피기. (지형, 뿌리기)
//==============================================================================
function checkSceneUpright(object, path, kind, subject, sizeText) {
	const rotation = object.rotation;
	if (System.Array.isArray(rotation) && (rotation[0] !== 0 || rotation[1] !== 0 || rotation[2] !== 0)) {
		throw new SceneError3D(`${kind}Rotated`, `Scene3D: ${path}.rotation 이 돌아 있다. ${subject} 옮기기만 하고 돌리지 못한다.`, { pathList: [`${path}.rotation`] });
	}
	if (System.Array.isArray(object.scale) && !object.scale.every((value) => value === 1)) {
		throw new SceneError3D(`${kind}Scaled`, `Scene3D: ${path}.scale 이 1 이 아니다. ${subject} 늘리지 못한다. (${sizeText})`, { pathList: [`${path}.scale`] });
	}
}

//==============================================================================
// 적은 칸의 값이 되는 범위인지 살피기.
//==============================================================================
function checkRange(record, name, recordPath, isValid, expectation) {
	const value = record[name];
	if (value !== undefined && value !== null && !isValid(value)) {
		throwInvalid(`${recordPath}.${name}`, expectation);
	}
}

//==============================================================================
// 뿌리기 물체 살피기. (함께 적지 못하는 칸, 옮기기만 하는 자리, 단계마다 모형이나 도형 하나, 값의 범위)
//==============================================================================
function checkSceneFoliage(object, path) {
	const foliage = object.foliage;
	const foliagePath = `${path}.foliage`;
	const excludedName = FOLIAGE_EXCLUDED_NAME_LIST.find((name) => object[name] !== undefined && object[name] !== null);
	if (excludedName !== undefined) {
		throw new SceneError3D("excludedWithFoliage", `Scene3D: ${path} 에 foliage 와 ${excludedName} 이(가) 같이 있다. 뿌리기의 모양과 재질은 foliage 에만 적는다.`, { nameList: [excludedName], pathList: [path] });
	}
	if (typeof foliage.file !== "string") {
		throwInvalid(`${foliagePath}.file`, expectFile("뿌리기 자료 파일의 경로"));
	}
	checkSceneUpright(object, path, "foliage", "뿌리기는", "크기는 심은 것마다 정한다");
	if (isRecord(foliage.wind)) {
		checkRange(foliage.wind, "strength", `${foliagePath}.wind`, (value) => value >= 0 && value <= 1, expectRange(0, 1));
	}
	checkRange(foliage, "types", foliagePath, (value) => value.length <= FOLIAGE_MAXIMUM_TYPES, expectCount("종류", FOLIAGE_MAXIMUM_TYPES));
	readFoliageTypes(foliage).forEach((type, typeIndex) => {
		const typePath = `${foliagePath}.types[${typeIndex}]`;
		if (!isRecord(type)) {
			throwInvalid(typePath, OBJECT_EXPECTED);
		}
		if (isRecord(type.collider)) {
			checkFoliageCollider(type.collider, `${typePath}.collider`);
		}
		checkRange(type, "levels", typePath, (value) => value.length <= FOLIAGE_MAXIMUM_LEVELS, expectCount("단계", FOLIAGE_MAXIMUM_LEVELS));
		readFoliageLevels(type).forEach((level, levelIndex) => {
			const levelPath = `${typePath}.levels[${levelIndex}]`;
			if (!isRecord(level) || (typeof level.model === "string") === isRecord(level.mesh)) {
				throwInvalid(levelPath, FOLIAGE_LEVEL_EXPECTED);
			}
			if (isRecord(level.mesh)) {
				checkFoliageMesh(level.mesh, `${levelPath}.mesh`);
			}
		});
	});
}

//==============================================================================
// 뿌리는 풀과 판의 값 살피기.
//==============================================================================
function checkFoliageMesh(mesh, path) {
	if (typeof mesh.type !== "string") {
		throwInvalid(`${path}.type`, createExpectation("choiceExpected", "\"grassTuft\" 나 \"crossPlane\"", ["grassTuft", "crossPlane"]));
	}
	for (const name of ["height", "bladeWidth", "width"]) {
		checkRange(mesh, name, path, (value) => value > 0, POSITIVE_NUMBER_EXPECTED);
	}
	for (const name of ["radius", "bend"]) {
		checkRange(mesh, name, path, (value) => value >= 0, expectMinimum(0));
	}
	for (const [name, maximum] of [["bladeCount", 256], ["planeCount", 8], ["segmentCount", mesh.type === "grassTuft" ? 8 : 16]]) {
		checkRange(mesh, name, path, (value) => System.Number.isInteger(value) && value >= 1 && value <= maximum, expectInteger(1, maximum));
	}
	checkRange(mesh, "groundNormal", path, (value) => value >= 0 && value <= 1, expectRange(0, 1));
	checkRange(mesh, "seed", path, (value) => System.Number.isInteger(value) && value >= 0 && value <= 0x7fffffff, expectInteger(0, 0x7fffffff, "0 이상의 정수"));
	for (const name of ["rootColor", "tipColor", "color"]) {
		checkRange(mesh, name, path, (value) => /^#[0-9a-fA-F]{6}$/.test(value), COLOR_EXPECTED);
	}
}

//==============================================================================
// 뿌리기의 종류 목록과 종류의 단계 목록. (적지 않았으면 빈 배열)
//==============================================================================
/**
 * @param { object } foliage - 물체의 foliage 칸.
 * @returns { Array<object> } 종류마다의 값. (뿌리기 자료의 종류와 같은 차례)
 */
export function readFoliageTypes(foliage) {
	return System.Array.isArray(foliage.types) ? foliage.types : [];
}

/**
 * @param { object } type - 종류의 값.
 * @returns { Array<object> } 단계마다의 값. (뿌리기 자료의 단계와 같은 차례)
 */
export function readFoliageLevels(type) {
	return System.Array.isArray(type.levels) ? type.levels : [];
}

//==============================================================================
// 지형의 레이어 목록. (적지 않았으면 빈 배열)
//==============================================================================
/**
 * @param { object } terrain - 물체의 terrain 칸.
 * @returns { Array<object> } 레이어마다의 값.
 */
export function readTerrainLayers(terrain) {
	return System.Array.isArray(terrain.layers) ? terrain.layers : [];
}

//==============================================================================
// 카메라 하나 살피기.
//==============================================================================
/**
 * @param { object } camera - 카메라.
 * @param { string } path - 알림 글에 쓸 자리.
 */
export function checkSceneCamera(camera, path) {
	checkSceneValue(camera, { table: CAMERA_TABLE }, path);
}

//==============================================================================
// 구역 하나 살피기.
//==============================================================================
/**
 * @param { string } section - SceneSection3D.
 * @param { any } values - 구역의 값.
 */
export function checkSceneSection(section, values) {
	checkSceneValue(values, SCENE_TABLE[section], section);
	if (section === SceneSection3D.fog && isRecord(values)) {
		for (const name of ["color", "startDistance", "endDistance"]) {
			if (values[name] === undefined || values[name] === null) {
				throw new SceneError3D("fogIncomplete", `Scene3D: fog.${name} 이(가) 없다. 안개는 color, startDistance, endDistance 를 모두 적는다.`, { nameList: [name], pathList: [`fog.${name}`] });
			}
		}
	}
}

//==============================================================================
// 이름 있는 목록 살피기. (이름이 비었거나 겹치면 던진다, 부모와 재질과 카메라를 이름으로 가리킨다)
//==============================================================================
function checkNames(list, path) {
	const nameSet = new System.Set();
	(list !== undefined && list !== null ? list : []).forEach((item, index) => {
		if (!isRecord(item) || typeof item.name !== "string" || item.name === "") {
			throw new SceneError3D("nameMissing", `Scene3D: ${path}[${index}].name 이(가) 없다.`, { pathList: [`${path}[${index}].name`] });
		}
		if (nameSet.has(item.name)) {
			throw new SceneError3D("nameRepeated", `Scene3D: ${path} 에 이름 "${item.name}" 이(가) 겹친다.`, { nameList: [item.name], pathList: [`${path}[${index}].name`] });
		}
		nameSet.add(item.name);
	});
	return nameSet;
}

//==============================================================================
// 물체의 부모 살피기. (없는 부모, 돌고 도는 부모)
//==============================================================================
/**
 * @param { Array<object> } objects - 살필 물체 목록.
 * @param { Function } [findObject] - (이름) → 물체나 undefined. (기본은 그 목록에서 찾는다, 부모가 바뀐 물체만 살필 때 준다)
 */
export function checkSceneParents(objects, findObject = null) {
	const objectTable = findObject === null ? new System.Map(objects.map((object) => [object.name, object])) : null;
	const checkedSet = new System.Set(); // 맨 위까지 이어지는 것을 본 물체. (위는 다시 보지 않는다)
	for (const object of objects) {
		const visitedSet = new System.Set([object.name]);
		let current = object;
		while (typeof current.parent === "string" && !checkedSet.has(current.name)) {
			const parent = objectTable !== null ? objectTable.get(current.parent) : findObject(current.parent);
			if (parent === undefined) {
				throw new SceneError3D("parentMissing", `Scene3D: 물체 "${current.name}" 의 부모 "${current.parent}" 이(가) 없다.`, { nameList: [current.parent], pathList: [`objects "${current.name}".parent`] });
			}
			if (visitedSet.has(parent.name)) {
				throw new SceneError3D("parentCycle", `Scene3D: 물체 "${object.name}" 의 부모가 돌고 돈다.`, { nameList: [object.name], pathList: [`objects "${object.name}".parent`] });
			}
			visitedSet.add(parent.name);
			current = parent;
		}
		visitedSet.forEach((name) => checkedSet.add(name));
	}
}

//==============================================================================
// 카메라와 반사 프로브가 달린 물체 살피기. (없는 물체면 던진다)
//==============================================================================
/**
 * @param { Array<object> | null | undefined } list - 카메라나 반사 프로브의 목록.
 * @param { string } listName - 알림 글에 쓸 목록의 이름.
 * @param { Function } hasObject - (이름) → 그 물체가 있으면 true.
 */
export function checkSceneAttachments(list, listName, hasObject) {
	(list !== undefined && list !== null ? list : []).forEach((item, index) => {
		if (typeof item.parent === "string" && !hasObject(item.parent)) {
			throw new SceneError3D("parentMissing", `Scene3D: ${listName}[${index}] 의 부모 "${item.parent}" 이(가) objects 에 없다.`, { nameList: [item.parent], pathList: [`${listName}[${index}].parent`] });
		}
	});
}

//==============================================================================
// 씬 글 읽기. (꼴을 살핀 JSON 을 돌려준다, 모르는 칸은 그대로 든다)
//==============================================================================
/**
 * @param { string } jsonText - .scene3d.json 의 글. (앞의 BOM 은 버린다)
 * @returns { object } 씬 문서. (글이 JSON 이 아니거나, 3D 씬이 아니거나, 이 엔진보다 새 판이거나, 아는 칸의 꼴이 틀리면 던진다)
 */
export function parseSceneText(jsonText) {
	let data = null;
	try {
		data = System.JSON.parse(jsonText.charCodeAt(0) === 0xfeff ? jsonText.slice(1) : jsonText);
	}
	catch (error) {
		throw new SceneError3D("fileNotJson", `Scene3D: 씬 파일이 JSON 이 아니다. (${error.message})`, { nameList: [error.message] });
	}
	if (!isRecord(data) || data.kind !== SCENE3D_KIND) {
		throw new SceneError3D("fileNotScene", `Scene3D: 3D 씬 파일이 아니다. (맨 위의 kind 가 "${SCENE3D_KIND}" 여야 한다)`, { pathList: ["kind"] });
	}
	if (!System.Number.isInteger(data.version) || data.version < 1) {
		throw new SceneError3D("versionInvalid", "Scene3D: version 은 1 이상의 정수여야 한다.", { pathList: ["version"] });
	}
	if (data.version > SCENE3D_VERSION) {
		throw new SceneError3D("versionTooNew", `Scene3D: 이 엔진이 읽는 씬 파일은 ${SCENE3D_VERSION} 판까지다. (파일은 ${data.version} 판)`, { nameList: [SCENE3D_VERSION, data.version], pathList: ["version"] });
	}
	checkSceneRecord(data, SCENE_TABLE, "");
	for (const section of System.Object.values(SceneSection3D)) {
		checkSceneSection(section, data[section]);
	}
	checkSceneNavigation(data.navigation);
	checkSceneLightBaking(data.lightBaking);
	const cameraNameSet = checkNames(data.cameras, "cameras");
	if (typeof data.activeCamera === "string" && !cameraNameSet.has(data.activeCamera)) {
		throw new SceneError3D("cameraMissing", `Scene3D: activeCamera "${data.activeCamera}" 이(가) cameras 에 없다.`, { nameList: [data.activeCamera], pathList: ["activeCamera"] });
	}
	const materialNameSet = checkNames(data.materials, "materials");
	const objects = System.Array.isArray(data.objects) ? data.objects : [];
	const objectNameSet = checkNames(objects, "objects");
	objects.forEach((object, index) => {
		checkSceneObject(object, `objects[${index}]`);
		for (const materialName of readObjectMaterialNames(object)) {
			if (!materialNameSet.has(materialName)) {
				throw new SceneError3D("materialMissing", `Scene3D: 물체 "${object.name}" 의 재질 "${materialName}" 이(가) materials 에 없다.`, { nameList: [materialName], pathList: [`objects "${object.name}"`] });
			}
		}
	});
	checkSceneParents(objects);
	checkSceneAttachments(data.cameras, "cameras", (name) => objectNameSet.has(name));
	checkSceneAttachments(data.reflectionProbes, "reflectionProbes", (name) => objectNameSet.has(name));
	return data;
}

//==============================================================================
// 프리팹 안의 물체를 구웠을 때의 이름. (놓은 물체의 lightmapNames 에 적은 이름, 적지 않았으면 "놓은 물체/안의 물체")
// - 라이트맵을 구운 뒤에 물체를 프리팹으로 묶어도 다시 굽지 않게 한다. 안의 프리팹에 적으면 그 안쪽은 "적은 이름/나머지" 가 된다.
//==============================================================================
/**
 * @param { object } data - 놓은 물체의 칸.
 * @param { string } partName - 프리팹 안에서의 이름. (안의 프리팹의 것은 "안의 프리팹/물체")
 * @returns { string } 구웠을 때의 이름.
 */
export function readPartLightmapName(data, partName) {
	const names = data.lightmapNames;
	if (isRecord(names)) {
		for (let length = partName.length; length > 0; length = partName.lastIndexOf("/", length - 1)) {
			const name = partName.slice(0, length);
			if (System.Object.prototype.hasOwnProperty.call(names, name)) {
				return names[name] + partName.slice(length);
			}
		}
	}
	return `${typeof data.lightmapName === "string" ? data.lightmapName : data.name}/${partName}`;
}

//==============================================================================
// 프리팹 파일의 물체와 재질을 씬에서 본 것으로. (파일의 경로는 프리팹의 폴더에서 풀고, 재질의 이름은 파일마다 따로인 "파일#이름" 이 된다)
// - 카메라와 빛, 환경, 후처리 같은 구역은 읽지 않는다. 빈 자리(isSlot)와 구울 때의 이름은 그 파일의 것이라 뺀다.
//==============================================================================
/**
 * @param { object } data - parseSceneText 가 돌려준 문서.
 * @param { string } file - 프리팹 파일의 경로. (씬 파일의 폴더에서 본 자리)
 * @returns { { file: string, materials: Array<object>, objects: Array<object> } } 재질과 물체. (물체의 이름과 부모는 파일의 것 그대로)
 */
export function readScenePrefab(data, file) {
	const directory = readSceneDirectory(file);
	const readMaterialName = (name) => `${file}#${name}`;
	const materials = (isRecord(data) && System.Array.isArray(data.materials) ? data.materials : []).map((material) => {
		const result = { ...cloneSceneValue(material), name: readMaterialName(material.name) };
		const table = MATERIAL_TABLE_BY_TYPE[readMaterialType(material)];
		for (const name of System.Object.keys(result)) {
			if (table[name] !== "texture") {
				continue;
			}
			if (typeof result[name] === "string") {
				result[name] = joinScenePath(directory, result[name]);
			}
			else if (isRecord(result[name])) {
				result[name].file = joinScenePath(directory, result[name].file);
			}
		}
		return result;
	});
	const objects = (System.Array.isArray(data.objects) ? data.objects : []).map((object) => {
		const result = cloneSceneValue(object);
		delete result.isSlot;
		delete result.lightmapName;
		delete result.lightmapNames;
		for (const name of ["model", "prefab"]) {
			if (typeof result[name] === "string") {
				result[name] = joinScenePath(directory, result[name]);
			}
		}
		if (isRecord(result.terrain)) {
			result.terrain.file = joinScenePath(directory, result.terrain.file);
			for (const layer of readTerrainLayers(result.terrain)) {
				for (const name of TERRAIN_LAYER_TEXTURE_NAME_LIST) {
					if (typeof layer[name] === "string") {
						layer[name] = joinScenePath(directory, layer[name]);
					}
				}
			}
		}
		const foliageLevelList = isRecord(result.foliage) ? readFoliageTypes(result.foliage).flatMap(readFoliageLevels) : [];
		if (isRecord(result.foliage)) {
			result.foliage.file = joinScenePath(directory, result.foliage.file);
			for (const level of foliageLevelList) {
				if (typeof level.model === "string") {
					level.model = joinScenePath(directory, level.model);
				}
			}
		}
		for (const user of [result, ...(System.Array.isArray(result.drawableMaterials) ? result.drawableMaterials : []), ...foliageLevelList]) {
			if (typeof user.material === "string") {
				user.material = readMaterialName(user.material);
			}
		}
		return result;
	});
	return { file: file, materials: materials, objects: objects };
}

//==============================================================================
// 물체가 쓰는 재질의 이름들.
//==============================================================================
/**
 * @param { object } object - 물체.
 * @returns { Array<string> } 이름. (겹칠 수 있다)
 */
export function readObjectMaterialNames(object) {
	const nameList = typeof object.material === "string" ? [object.material] : [];
	const foliageLevelList = isRecord(object.foliage) ? readFoliageTypes(object.foliage).flatMap(readFoliageLevels) : [];
	for (const entry of [...(System.Array.isArray(object.drawableMaterials) ? object.drawableMaterials : []), ...foliageLevelList]) {
		if (typeof entry.material === "string") {
			nameList.push(entry.material);
		}
	}
	return nameList;
}

//==============================================================================
// 그리는 차례가 화면을 바꾸는 꼴인지. (스텐실, 깊이를 쓰지 않거나 견주는 법을 바꾼 것, 이런 물체는 같은 모형끼리 묶어 차례를 바꾸지 않는다)
//==============================================================================
/**
 * @param { object | null | undefined } settings - 재질이나 물체의 drawOptions.
 * @returns { boolean } 차례를 지켜야 하면 true.
 */
export function isDrawOrderFixed(settings) {
	return isRecord(settings) && (isRecord(settings.stencilState) || settings.depthWrite === false || settings.depthTest === false || (typeof settings.depthCompare === "string" && settings.depthCompare !== "lessEqual"));
}

//==============================================================================
// 값 하나를 글로. (열쇠와 값의 객체는 줄마다 한 칸, 수와 글만 든 배열은 한 줄, 그 밖의 배열은 줄마다 하나)
//==============================================================================
function writeSceneValue(value, indentation) {
	if (System.Array.isArray(value)) {
		if (value.length === 0) {
			return "[]";
		}
		if (value.every((item) => typeof item !== "object" || item === null)) {
			return "[" + value.map((item) => System.JSON.stringify(item)).join(", ") + "]";
		}
		const childIndentation = indentation + "\t";
		return "[\n" + value.map((item) => childIndentation + writeSceneValue(item, childIndentation)).join(",\n") + "\n" + indentation + "]";
	}
	if (isRecord(value)) {
		const nameList = System.Object.keys(value).filter((name) => value[name] !== undefined);
		if (nameList.length === 0) {
			return "{}";
		}
		const childIndentation = indentation + "\t";
		return "{\n" + nameList.map((name) => `${childIndentation}${System.JSON.stringify(name)}: ${writeSceneValue(value[name], childIndentation)}`).join(",\n") + "\n" + indentation + "}";
	}
	return System.JSON.stringify(value);
}

//==============================================================================
// 씬 문서를 글로. (칸의 차례는 문서의 차례 그대로라, 읽은 파일을 고쳐 쓰면 고친 줄만 달라진다)
//==============================================================================
/**
 * @param { object } data - 씬 문서.
 * @returns { string } 탭으로 들여쓴 JSON 글. (끝에 줄바꿈 하나, 같은 문서면 바이트까지 같다)
 */
export function writeSceneText(data) {
	return writeSceneValue(data, "") + "\n";
}

//==============================================================================
// 문서 값의 깊은 사본. (JSON 의 값만 든다, undefined 칸은 뺀다)
//==============================================================================
/**
 * @param { any } value - 값.
 * @returns { any } 사본.
 */
export function cloneSceneValue(value) {
	if (System.Array.isArray(value)) {
		return value.map(cloneSceneValue);
	}
	if (isRecord(value)) {
		const result = {};
		for (const name of System.Object.keys(value)) {
			if (value[name] !== undefined) {
				result[name] = cloneSceneValue(value[name]);
			}
		}
		return result;
	}
	return value;
}

//==============================================================================
// 준 칸만 고친 사본. (안쪽 객체도 준 칸만, 배열과 값은 통째로 바꾸고, null 은 그 칸을 지운다)
//==============================================================================
/**
 * @param { object | null | undefined } record - 지금 값.
 * @param { object } changes - 고칠 칸.
 * @returns { object } 고친 새 객체. (있던 칸의 차례는 그대로, 새 칸은 뒤에)
 */
export function mergeSceneRecord(record, changes) {
	const result = isRecord(record) ? { ...record } : {};
	for (const name of System.Object.keys(changes)) {
		const value = changes[name];
		if (value === undefined) {
			continue;
		}
		if (value === null) {
			delete result[name];
		}
		else if (isRecord(value)) {
			result[name] = mergeSceneRecord(result[name], value);
		}
		else {
			result[name] = cloneSceneValue(value);
		}
	}
	return result;
}

//==============================================================================
// 두 문서 값이 같은지. (칸의 차례는 보지 않는다)
//==============================================================================
/**
 * @param { any } value - 값.
 * @param { any } other - 견줄 값.
 * @returns { boolean } 같으면 true.
 */
export function isSameSceneValue(value, other) {
	if (value === other) {
		return true;
	}
	if (System.Array.isArray(value)) {
		return System.Array.isArray(other) && value.length === other.length && value.every((item, index) => isSameSceneValue(item, other[index]));
	}
	if (!isRecord(value) || !isRecord(other)) {
		return (value === undefined || value === null) && (other === undefined || other === null);
	}
	const nameSet = new System.Set([...System.Object.keys(value), ...System.Object.keys(other)]);
	for (const name of nameSet) {
		if (!isSameSceneValue(value[name], other[name])) {
			return false;
		}
	}
	return true;
}

//==============================================================================
// 주소틀이 있거나 / 로 시작하는 경로인지. (씬 파일의 폴더에 잇지 않는다)
//==============================================================================
/**
 * @param { string } path - 경로. (역슬래시는 / 로 바꾼 것)
 * @returns { boolean } 이어 붙이지 않을 경로면 true.
 */
export function isAbsolutePath(path) {
	return /^([a-zA-Z][a-zA-Z0-9+.-]*:|\/)/.test(path);
}

//==============================================================================
// 폴더에 경로 잇기. (역슬래시를 / 로, "." 과 ".." 마디를 풀고 빈 마디를 줄인다, 위로 넘치는 ".." 은 남긴다)
//==============================================================================
/**
 * @param { string } directory - 폴더. (빈 글이면 씬 파일의 폴더)
 * @param { string } path - 그 폴더에서 본 경로. (주소틀이 있거나 / 로 시작하면 그대로)
 * @returns { string } 씬 파일의 폴더에서 본 경로.
 */
export function joinScenePath(directory, path) {
	const slashedPath = path.replaceAll("\\", "/");
	if (isAbsolutePath(slashedPath)) {
		return slashedPath;
	}
	const partList = [];
	for (const part of (directory === "" ? slashedPath : `${directory}/${slashedPath}`).split("/")) {
		if (part === "" || part === ".") {
			continue;
		}
		if (part === ".." && partList.length > 0 && partList[partList.length - 1] !== "..") {
			partList.pop();
			continue;
		}
		partList.push(part);
	}
	return partList.join("/");
}

//==============================================================================
// 파일이 든 폴더. (마디가 하나면 빈 글)
//==============================================================================
/**
 * @param { string } path - 파일 경로.
 * @returns { string } 폴더.
 */
export function readSceneDirectory(path) {
	const slashIndex = path.replaceAll("\\", "/").lastIndexOf("/");
	return slashIndex >= 0 ? path.slice(0, slashIndex) : "";
}

//==============================================================================
// 씬 파일의 주소에서 본 파일의 주소. (경로의 마디는 글자 그대로라 #, ?, % 도 이름의 글자로 본다)
//==============================================================================
/**
 * @param { string } sceneUrl - 씬 파일의 주소. (절대 주소)
 * @param { string } path - 씬 파일에서 본 경로.
 * @returns { string } 받을 주소.
 */
export function readSceneFileUrl(sceneUrl, path) {
	if (isAbsolutePath(path)) {
		return new System.URL(path, sceneUrl).href;
	}
	return new System.URL(path.split("/").map(System.encodeURIComponent).join("/"), sceneUrl).href;
}
