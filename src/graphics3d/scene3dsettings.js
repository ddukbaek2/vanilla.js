//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { ColorSpace } from "../core/graphic/colorspace.js";
import { QualityItem } from "../core/qualitysettings.js";
import { LightEnvironment, LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS } from "./lightenvironment.js";
import { LitMaterial } from "./litmaterial.js";
import { PostProcessStack } from "./postprocessstack.js";
import { ProceduralSky } from "./proceduralsky.js";
import { isDataTextureName, MATERIAL_STATE_TABLE, MATERIAL_TABLE_BY_TYPE, MESH_PARAMETER_TABLE, readMaterialType } from "./scene3ddocument.js";
import { ScreenOutline } from "./screenoutline.js";
import { SkinMaterial } from "./skinmaterial.js";
import { SKIN_SHADING_EYE, SKIN_SHADING_FACIALHAIR, SKIN_SHADING_FLUID, SKIN_SHADING_HAIR, SKIN_SHADING_OCCLUSION, SKIN_SHADING_SKIN } from "./skinshader.js";
import { StencilState } from "./stencilstate.js";
import { createSurfaceDrawOptions } from "./toon/glbmeshreader.js";
import { createBoxGeometry, createCapsuleGeometry, createCylinderGeometry, createDoorwayGeometry, createPrismGeometry, createPyramidGeometry, createRoundedBoxGeometry, createSphereGeometry, createStairsGeometry, createTorusGeometry, createWedgeGeometry } from "./toon/meshbuilder.js";
import { ToonLightResponse } from "./toon/toonlightresponse.js";
import { ToonMaterial } from "./toon/toonmaterial.js";
import { UnlitMaterial } from "./unlitmaterial.js";


//==============================================================================
// 씬 파일의 값을 엔진 객체에 걸기. (안쪽용, Scene3D 가 부른다, 러스트 판 src/graphics3d/scene3dsettings.rs 와 같은 차례와 처음 값)
// - 적지 않은 칸은 갓 지은 엔진 객체의 값이다. 그래서 엔진의 처음 값이 바뀌면 씬 파일도 저절로 따라간다.
// - 품질 항목을 따르는 칸은 파일에 적었을 때만 세터를 부른다. (세터를 부르면 품질을 따르지 않게 되므로)
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const SKIN_SHADING_TABLE = System.Object.freeze({
	skin: SKIN_SHADING_SKIN,
	eye: SKIN_SHADING_EYE,
	hair: SKIN_SHADING_HAIR,
	occlusion: SKIN_SHADING_OCCLUSION,
	fluid: SKIN_SHADING_FLUID,
	facialHair: SKIN_SHADING_FACIALHAIR,
});

// 툰 바깥선 껍데기의 처음 값. (ToonRenderer 의 생성 값)
const DEFAULT_OUTLINE_COLOR = System.Object.freeze([0.05, 0.05, 0.08, 1]);
const DEFAULT_OUTLINE_DISTANCE_SCALE = System.Object.freeze({ referenceDistance: 0, minimumScale: 0.5, maximumScale: 4 });

// 후처리 칸마다의 처음 값. (PostProcessStack 의 생성 값과 세터의 기본 인자)
const DEFAULT_BLOOM = System.Object.freeze({ isEnabled: true, strength: 0.6, thresholdStart: 0.9, thresholdEnd: 1.6, threshold: 1, knee: 0.25 });
const DEFAULT_COLOR_GRADE = System.Object.freeze({ saturation: 1, contrast: 1, toneColor: [1, 1, 1], toneAmount: 0, hazeColor: [0, 0, 0], hazeAmount: 0 });
const DEFAULT_AMBIENT_OCCLUSION = System.Object.freeze({ intensity: 0.5, radius: 0.5, resolutionScale: 0.5, directLightingStrength: 0 });
const DEFAULT_CREASE = System.Object.freeze({ angle: 60, width: 1, opacity: 1 });
const DEFAULT_SCREEN_OUTLINE_WIDTH = 2;


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 적은 칸인지. (null 과 undefined 는 적지 않은 것)
//==============================================================================
/**
 * @param { any } value - 값.
 * @returns { boolean } 적었으면 true.
 */
export function isGiven(value) {
	return value !== undefined && value !== null;
}

//==============================================================================
// 칸 하나 읽기. (적지 않았으면 처음 값)
//==============================================================================
function readValue(settings, name, defaultValue) {
	const value = settings[name];
	return value !== undefined && value !== null ? value : defaultValue;
}

//==============================================================================
// 객체인 칸 읽기. (적지 않았으면 빈 객체)
//==============================================================================
function readGroup(settings, name) {
	const value = settings[name];
	return value !== undefined && value !== null ? value : {};
}

//==============================================================================
// 적은 칸만 든 사본. (옵션 객체를 받는 세터에 넘길 때, null 칸이 처음 값을 가리지 않게)
//==============================================================================
function readGivenValues(settings) {
	const result = {};
	for (const name of System.Object.keys(settings)) {
		if (isGiven(settings[name])) {
			result[name] = settings[name];
		}
	}
	return result;
}

//==============================================================================
// 점광과 스포트라이트 걸기. (light 구역의 pointLights, 그 뒤에 물체에 단 것)
//==============================================================================
/**
 * @param { LightEnvironment } lightEnvironment - 장면 빛.
 * @param { object } settings - light 구역.
 * @param { Array<object> } objectLightList - 물체에 단 점광과 스포트라이트. (createObjectLight)
 */
export function applyPointLights(lightEnvironment, settings, objectLightList) {
	lightEnvironment.setPointLights([...readValue(settings, "pointLights", []).map((pointLight) => ({ position: [0, 0, 0], ...readGivenValues(pointLight) })), ...objectLightList]);
}

//==============================================================================
// 물체에 단 빛의 월드 값. (자리는 물체의 자리, 스포트라이트는 물체의 -Z 쪽, 물체의 크기는 범위를 바꾸지 않는다)
//==============================================================================
/**
 * @param { object } settings - 물체의 light 칸.
 * @param { Matrix4 } worldMatrix - 물체의 월드 행렬.
 * @returns { object } LightEnvironment.setPointLights 가 받는 빛 하나.
 */
export function createObjectLight(settings, worldMatrix) {
	const { type, direction, innerConeAngle, outerConeAngle, ...values } = readGivenValues(settings);
	const elements = worldMatrix.getElements();
	const pointLight = { ...values, position: [elements[12], elements[13], elements[14]] };
	if (type === "spot") {
		pointLight.direction = [-elements[8], -elements[9], -elements[10]];
		System.Object.assign(pointLight, readGivenValues({ innerConeAngle: innerConeAngle, outerConeAngle: outerConeAngle }));
	}
	return pointLight;
}

//==============================================================================
// 장면 빛 걸기. (해, 바탕빛, 채움 빛, 점광과 스포트라이트, 안개)
//==============================================================================
/**
 * @param { object } lightSet - ToonLightSet. (렌더러의 기본 빛 묶음)
 * @param { object } settings - light 구역.
 * @param { object | null | undefined } fog - fog 구역.
 * @param { Array<object> } objectLightList - 물체에 단 점광과 스포트라이트. (createObjectLight)
 */
export function applyLightSettings(lightSet, settings, fog, objectLightList) {
	const lightEnvironment = lightSet.getLightEnvironment();
	const defaults = new LightEnvironment();
	lightEnvironment.setLight(readValue(settings, "sunDirection", defaults.getSunDirection()), readValue(settings, "sunColor", defaults.getSunColor()), readValue(settings, "skyColor", defaults.getSkyColor()), readValue(settings, "groundColor", defaults.getGroundColor()));
	const defaultFillLight = defaults.getFillLight();
	lightEnvironment.setFillLight(readValue(settings, "fillDirection", defaultFillLight.direction), readValue(settings, "fillColor", defaultFillLight.color));
	applyPointLights(lightEnvironment, settings, objectLightList);
	lightEnvironment.setPointLightLimit(readValue(settings, "pointLightLimit", LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS));
	lightEnvironment.setQualityFollowing(QualityItem.pointLightLimit, !isGiven(settings.pointLightLimit));
	lightEnvironment.setSunBakeMode(readValue(settings, "sunBakeMode", defaults.getSunBakeMode()));
	lightEnvironment.setFillBakeMode(readValue(settings, "fillBakeMode", defaults.getFillBakeMode()));
	lightEnvironment.setLightmapDirectional(readValue(settings, "isLightmapDirectional", defaults.isLightmapDirectional()));
	lightEnvironment.setQualityFollowing(QualityItem.lightmapDirectional, !isGiven(settings.isLightmapDirectional));
	lightEnvironment.setLightmapBicubic(readValue(settings, "isLightmapBicubic", defaults.isLightmapBicubic()));
	lightEnvironment.setQualityFollowing(QualityItem.lightmapBicubic, !isGiven(settings.isLightmapBicubic));
	lightSet.getLightResponse().setLightModel({ isEnergyNormalized: settings.isEnergyNormalized === true });
	if (isGiven(fog) && fog.isEnabled !== false) {
		lightEnvironment.setFog(fog.color, fog.startDistance, fog.endDistance);
	}
	else {
		lightEnvironment.clearFog();
	}
}

//==============================================================================
// 환경의 값 걸기. (환경맵은 부르는 쪽이 지어 준다)
//==============================================================================
/**
 * @param { LightEnvironment } lightEnvironment - 장면 빛.
 * @param { object } settings - environment 구역.
 * @param { EnvironmentMap | null } environmentMap - 받을 환경맵.
 */
export function applyEnvironmentSettings(lightEnvironment, settings, environmentMap) {
	const defaults = new LightEnvironment();
	if (lightEnvironment.getEnvironmentMap() !== environmentMap) {
		lightEnvironment.setEnvironmentMap(environmentMap);
	}
	lightEnvironment.setIndirectMode(readValue(settings, "indirectMode", defaults.getIndirectMode()));
	lightEnvironment.setEnvironmentRotation(readValue(settings, "rotation", defaults.getEnvironmentRotation()));
	lightEnvironment.setEnvironmentExposure(readValue(settings, "exposure", defaults.getEnvironmentExposure()));
	lightEnvironment.setReflectionIntensity(readValue(settings, "reflectionIntensity", defaults.getReflectionIntensity()));
	lightEnvironment.setReflectionEnabled(readValue(settings, "isReflectionEnabled", defaults.isReflectionEnabled()));
	lightEnvironment.setQualityFollowing(QualityItem.environmentReflection, !isGiven(settings.isReflectionEnabled));
	lightEnvironment.setReflectionProbeBlending(readValue(settings, "isReflectionProbeBlending", defaults.isReflectionProbeBlending()));
	lightEnvironment.setQualityFollowing(QualityItem.reflectionProbeBlending, !isGiven(settings.isReflectionProbeBlending));
	lightEnvironment.setReflectionProbeBoxProjection(readValue(settings, "isReflectionProbeBoxProjection", defaults.isReflectionProbeBoxProjection()));
	lightEnvironment.setQualityFollowing(QualityItem.reflectionProbeBoxProjection, !isGiven(settings.isReflectionProbeBoxProjection));
	lightEnvironment.setSkyVisible(readValue(settings, "isSkyVisible", defaults.isSkyVisible()));
	lightEnvironment.setSkyBlur(readValue(settings, "skyBlur", defaults.getSkyBlur()));
}

//==============================================================================
// 절차 하늘의 값 걸기. (해 방향을 적지 않으면 장면 빛의 해를 따른다)
//==============================================================================
/**
 * @param { ProceduralSky } sky - 하늘.
 * @param { object } settings - environment.sky.
 */
export function applySkySettings(sky, settings) {
	const defaults = new ProceduralSky();
	sky.setZenithColor(readValue(settings, "zenithColor", defaults.getZenithColor()));
	sky.setHorizonColor(readValue(settings, "horizonColor", defaults.getHorizonColor()));
	sky.setGroundColor(readValue(settings, "groundColor", defaults.getGroundColor()));
	sky.setSunsetColor(readValue(settings, "sunsetColor", defaults.getSunsetColor()));
	sky.setSun({ ...defaults.getSun(), ...readGivenValues(readGroup(settings, "sun")) });
	if (isGiven(settings.sunDirection)) {
		sky.setSunDirection(settings.sunDirection);
	}
	else {
		sky.setSunFollowing(true);
	}
}

//==============================================================================
// 툰의 빛 반응 걸기. (그늘은 하나만 산다: 램프 텍스처, 그늘 램프, 회색 칸, 고른 칸, 그늘 셋의 차례로 앞엣것이 이긴다)
//==============================================================================
/**
 * @param { object } renderer - ToonRenderer.
 * @param { object } settings - toon 구역.
 * @param { WebGLTexture | null } rampTexture - rampTexture.file 로 지은 텍스처.
 */
export function applyToonSettings(renderer, settings, rampTexture) {
	const lightResponse = renderer.getLightSet().getLightResponse();
	const defaults = new ToonLightResponse();
	const rimLight = { ...defaults.getRimLight(), ...readGivenValues(readGroup(settings, "rimLight")) };
	lightResponse.setRimLight(rimLight.color, rimLight.power, rimLight.feather, rimLight.lightMask);
	lightResponse.setRimLift(readValue(readGroup(settings, "rimLight"), "lift", defaults.getRimLift()));
	const shadeRimLight = { ...defaults.getShadeRimLight(), ...readGivenValues(readGroup(settings, "shadeRimLight")) };
	lightResponse.setShadeRimLight(shadeRimLight.color, shadeRimLight.power);
	const rimShade = { ...defaults.getRimShade(), ...readGivenValues(readGroup(settings, "rimShade")) };
	lightResponse.setRimShade(rimShade.color, rimShade.strength, rimShade.border, rimShade.feather, rimShade.fresnelPower, rimShade.normalStrength);
	lightResponse.setBacklight({ ...defaults.getBacklight(), ...readGivenValues(readGroup(settings, "backlight")) });
	lightResponse.setLightColorUsage({ ...defaults.getLightColorUsage(), ...readGivenValues(readGroup(settings, "lightColorUsage")) });
	lightResponse.setLightIntensityLimited(readValue(settings, "isLightIntensityLimited", defaults.isLightIntensityLimited()));
	lightResponse.setEnvironmentDiffuse(readValue(settings, "isEnvironmentDiffuse", defaults.isEnvironmentDiffuse()));
	lightResponse.setLightProbeDiffuse(readValue(settings, "isLightProbeDiffuse", defaults.isLightProbeDiffuse()));
	lightResponse.setLightmapDiffuse(readValue(settings, "isLightmapDiffuse", defaults.isLightmapDiffuse()));
	const specular = { ...defaults.getSpecular(), ...readGivenValues(readGroup(settings, "specular")) };
	lightResponse.setSpecular(specular.strength, specular.exponent, specular.feather, specular.color);
	lightResponse.setSpecularRamp(readGivenValues(readGroup(settings, "specularRamp")));
	const rampSettings = readGroup(settings, "rampTexture");
	if (rampTexture !== null) {
		lightResponse.setRampTexture(rampTexture, readValue(rampSettings, "isHalfLambert", true), readGivenValues(rampSettings));
	}
	else {
		if (lightResponse.getRampTexture() !== null) {
			lightResponse.setRampTexture(null);
		}
		applyShadeSettings(lightResponse, settings);
	}
	renderer.setOutlineColor(readValue(settings, "outlineColor", DEFAULT_OUTLINE_COLOR));
	const outlineDistanceScale = { ...DEFAULT_OUTLINE_DISTANCE_SCALE, ...readGivenValues(readGroup(settings, "outlineDistanceScale")) };
	renderer.setOutlineDistanceScale(outlineDistanceScale.referenceDistance, outlineDistanceScale.minimumScale, outlineDistanceScale.maximumScale);
	const outlineFadeDistance = readGroup(settings, "outlineFadeDistance");
	renderer.setOutlineFadeDistance(readValue(outlineFadeDistance, "nearDistance", 0), readValue(outlineFadeDistance, "farDistance", 0));
}

//==============================================================================
// 그늘 걸기. (램프 텍스처가 없을 때)
//==============================================================================
function applyShadeSettings(lightResponse, settings) {
	if (isGiven(settings.shadeRamp)) {
		const shadeRamp = settings.shadeRamp;
		const positions = readValue(shadeRamp, "positions", []);
		lightResponse.setShadeRamp(positions, readValue(shadeRamp, "colors", []), readValue(shadeRamp, "feathers", positions.map(() => 0)), readValue(shadeRamp, "isHalfLambert", true));
		return;
	}
	if (isGiven(settings.bandRamp)) {
		lightResponse.setBandRamp(readValue(settings.bandRamp, "thresholds", []), readValue(settings.bandRamp, "values", []), readValue(settings.bandRamp, "isHalfLambert", true));
		return;
	}
	if (isGiven(settings.bandCount)) {
		lightResponse.setBandCount(settings.bandCount);
		return;
	}
	lightResponse.setShade(readGivenValues(readGroup(settings, "shade")));
}

//==============================================================================
// 후처리 짓기. (생성 옵션은 바꿀 수 없어 그 칸이 바뀌거나 적었던 칸을 지우면 다시 짓는다)
//==============================================================================
/**
 * @param { WebGL2RenderingContext } webGL2RenderingContext - 렌더링 컨텍스트.
 * @param { number } width - 출력 너비.
 * @param { number } height - 출력 높이.
 * @param { object } settings - postProcess 구역.
 * @param { string } colorSpace - ColorSpace.
 * @returns { PostProcessStack } 후처리.
 */
export function createPostProcess(webGL2RenderingContext, width, height, settings, colorSpace) {
	return new PostProcessStack(webGL2RenderingContext, width, height, {
		sampleCount: readValue(settings, "sampleCount", 0),
		useFloatColor: readValue(settings, "useFloatColor", true),
		depthBits: readValue(settings, "depthBits", 16),
		useDepthTexture: isGiven(settings.litArea), // setLitArea 가 씬 깊이로 월드 자리를 되짚는다.
		useStencil: readValue(settings, "useStencil", false),
		colorSpace: colorSpace,
	});
}

//==============================================================================
// 후처리의 값 걸기. (적은 칸만, 갓 지은 후처리나 적은 칸이 줄지 않은 후처리에)
//==============================================================================
/**
 * @param { PostProcessStack } postProcess - 후처리.
 * @param { object } settings - postProcess 구역. (litArea 는 카메라가 있어야 해 Scene3D 가 그릴 때 건다)
 * @param { object | null } colorLookup - colorLookup.file 을 읽은 색 표. ({ texture, domain })
 */
export function applyPostProcessSettings(postProcess, settings, colorLookup) {
	if (isGiven(settings.sampleCount) && settings.sampleCount !== 0) {
		postProcess.setSampleCount(settings.sampleCount);
	}
	if (isGiven(settings.resolutionScale)) {
		postProcess.setResolutionScale(settings.resolutionScale);
	}
	if (isGiven(settings.isMultisampleDiscardedAfterResolve)) {
		postProcess.setMultisampleDiscardedAfterResolve(settings.isMultisampleDiscardedAfterResolve);
	}
	if (isGiven(settings.exposure)) {
		postProcess.setExposure(settings.exposure);
	}
	if (isGiven(settings.toneMapping) || isGiven(settings.whitePoint)) {
		postProcess.setToneMapping(readValue(settings, "toneMapping", postProcess.getToneMapping()), isGiven(settings.whitePoint) ? { whitePoint: settings.whitePoint } : null);
	}
	if (isGiven(settings.bloom)) {
		applyBloomSettings(postProcess, settings.bloom);
	}
	if (isGiven(settings.glare)) {
		postProcess.setGlare(readGivenValues(settings.glare));
	}
	if (isGiven(settings.brightness)) {
		postProcess.setBrightness(settings.brightness);
	}
	if (isGiven(settings.colorGrade)) {
		const colorGrade = { ...DEFAULT_COLOR_GRADE, ...readGivenValues(settings.colorGrade) };
		postProcess.setColorGrade(colorGrade.saturation, colorGrade.contrast, colorGrade.toneColor, colorGrade.toneAmount, colorGrade.hazeColor, colorGrade.hazeAmount);
	}
	if (isGiven(settings.vignetteStrength)) {
		postProcess.setVignette(settings.vignetteStrength);
	}
	if (colorLookup !== null) {
		postProcess.setColorLookup(colorLookup.texture, readValue(readGroup(settings, "colorLookup"), "strength", 1), colorLookup.domain);
	}
	if (isGiven(settings.fxaa)) {
		postProcess.setFxaa(readValue(settings.fxaa, "isEnabled", true), readValue(settings.fxaa, "sharpenStrength", 0));
	}
	if (isGiven(settings.ambientOcclusion)) {
		applyAmbientOcclusionSettings(postProcess, settings.ambientOcclusion);
	}
	if (isGiven(settings.capsuleOcclusion)) {
		postProcess.setCapsuleOcclusion(readGivenValues(settings.capsuleOcclusion));
	}
	if (isGiven(settings.depthRim)) {
		postProcess.setDepthRim(readGivenValues(settings.depthRim));
		postProcess.setQualityFollowing(QualityItem.depthRim, false); // 적은 것은 낮은 품질 단계가 끄지 않는다. (어디서 열어도 같은 화면)
	}
	if (isGiven(settings.subsurfaceScattering)) {
		postProcess.setSubsurfaceScattering(readGivenValues(settings.subsurfaceScattering));
	}
	if (isGiven(settings.screenReflection)) {
		postProcess.setScreenReflection(readGivenValues(settings.screenReflection));
		postProcess.setQualityFollowing(QualityItem.screenSpaceReflection, false);
	}
}

//==============================================================================
// 블룸 걸기. (levelCount 를 적으면 다단 블룸)
//==============================================================================
function applyBloomSettings(postProcess, settings) {
	const bloom = { ...DEFAULT_BLOOM, ...readGivenValues(settings) };
	postProcess.setBloom(bloom.isEnabled, bloom.strength, bloom.thresholdStart, bloom.thresholdEnd);
	if (bloom.levelCount !== undefined) {
		postProcess.setBloomLevels(bloom.levelCount, bloom.threshold, bloom.knee);
	}
	if (bloom.isFloatColor !== undefined) {
		postProcess.setBloomFloatColor(bloom.isFloatColor);
	}
	if (bloom.resolutionScale !== undefined) {
		postProcess.setBloomResolutionScale(bloom.resolutionScale);
	}
	if (bloom.maximumIterationCount !== undefined) {
		postProcess.setBloomMaximumIterationCount(bloom.maximumIterationCount);
	}
}

//==============================================================================
// 모서리 어둠 걸기. (isEnabled 를 적지 않으면 켤지와 해상도는 품질 단계의 몫이다)
//==============================================================================
function applyAmbientOcclusionSettings(postProcess, settings) {
	const ambientOcclusion = { ...DEFAULT_AMBIENT_OCCLUSION, ...readGivenValues(settings) };
	if (ambientOcclusion.isEnabled !== undefined) {
		postProcess.setAmbientOcclusion(ambientOcclusion.isEnabled, ambientOcclusion.intensity, ambientOcclusion.radius, ambientOcclusion.resolutionScale, ambientOcclusion.directLightingStrength);
	}
	else {
		postProcess.setAmbientOcclusionParameters(ambientOcclusion.intensity, ambientOcclusion.radius, ambientOcclusion.directLightingStrength);
	}
	if (ambientOcclusion.method !== undefined) {
		postProcess.setAmbientOcclusionMethod(ambientOcclusion.method);
	}
	if (ambientOcclusion.color !== undefined) {
		postProcess.setAmbientOcclusionColor(ambientOcclusion.color);
	}
	if (ambientOcclusion.isMultiBounce !== undefined) {
		postProcess.setAmbientOcclusionMultiBounce(ambientOcclusion.isMultiBounce);
	}
}

//==============================================================================
// 화면 바깥선 짓기.
//==============================================================================
/**
 * @param { WebGL2RenderingContext } webGL2RenderingContext - 렌더링 컨텍스트.
 * @param { string } colorSpace - ColorSpace.
 * @returns { ScreenOutline } 화면 바깥선.
 */
export function createScreenOutline(webGL2RenderingContext, colorSpace) {
	return new ScreenOutline(webGL2RenderingContext, { colorSpace: colorSpace });
}

//==============================================================================
// 화면 바깥선의 값 걸기. (적은 칸만)
//==============================================================================
/**
 * @param { ScreenOutline } screenOutline - 화면 바깥선.
 * @param { object } settings - screenOutline 구역.
 */
export function applyScreenOutlineSettings(screenOutline, settings) {
	if (isGiven(settings.color)) {
		screenOutline.setColor(settings.color);
	}
	screenOutline.clearLineColors();
	for (const entry of readValue(settings, "lineColors", [])) {
		if (isGiven(entry.lineId) && isGiven(entry.color)) {
			screenOutline.setLineColor(entry.lineId, entry.color);
		}
	}
	if (isGiven(settings.width) || isGiven(settings.unit)) {
		screenOutline.setWidth(readValue(settings, "width", DEFAULT_SCREEN_OUTLINE_WIDTH), readValue(settings, "unit", undefined));
	}
	if (isGiven(settings.crease)) {
		const crease = { ...DEFAULT_CREASE, ...readGivenValues(settings.crease) };
		screenOutline.setCrease(crease.angle, crease.width, crease.opacity);
	}
	if (isGiven(settings.focusDistance)) {
		screenOutline.setFocusDistance(settings.focusDistance);
	}
	if (isGiven(settings.depthThreshold)) {
		screenOutline.setDepthThreshold(settings.depthThreshold);
	}
	if (isGiven(settings.depthMargin)) {
		screenOutline.setDepthMargin(settings.depthMargin);
	}
	if (isGiven(settings.resolutionScale)) {
		screenOutline.setResolutionScale(settings.resolutionScale);
	}
}

//==============================================================================
// 적었던 칸이 지워졌는지. (안쪽 객체까지, 지워진 칸은 처음 값으로 돌아가야 해 객체를 다시 짓는다)
//==============================================================================
/**
 * @param { any } previous - 앞의 값.
 * @param { any } next - 지금 값.
 * @returns { boolean } 지워진 칸이 있으면 true.
 */
export function hasRemovedSetting(previous, next) {
	if (!isGiven(previous)) {
		return false;
	}
	if (!isGiven(next)) {
		return true;
	}
	if (typeof previous !== "object" || System.Array.isArray(previous)) {
		return false;
	}
	return System.Object.keys(previous).some((name) => hasRemovedSetting(previous[name], next[name]));
}

//==============================================================================
// 기본 도형의 배열. (MeshBuilder.addPart 에 넘기는 도형)
//==============================================================================
/**
 * @param { object } settings - 물체의 mesh.
 * @returns { object } { positions, normals, indices, uvs }
 */
export function createSceneGeometry(settings) {
	const type = readValue(settings, "type", "box");
	const parameters = { ...MESH_PARAMETER_TABLE[type], ...readGivenValues(settings) };
	switch (type) {
		case "roundedBox": {
			return createRoundedBoxGeometry(parameters.width, parameters.height, parameters.depth, parameters.segments, parameters.radius);
		}
		case "sphere": {
			return createSphereGeometry(parameters.radius, parameters.widthSegments, parameters.heightSegments);
		}
		case "cylinder": {
			return createCylinderGeometry(parameters.radiusTop, parameters.radiusBottom, parameters.height, parameters.radialSegments);
		}
		case "capsule": {
			return createCapsuleGeometry(parameters.radius, parameters.length, parameters.capSegments, parameters.radialSegments);
		}
		case "torus": {
			return createTorusGeometry(parameters.radius, parameters.tube, parameters.radialSegments, parameters.tubularSegments);
		}
		case "plane": {
			// 위(+Y)를 보는 네모 한 장. (u 는 +X, v 는 +Z 로 커진다, 상자의 윗면과 같은 자리)
			const halfWidth = parameters.width * 0.5;
			const halfDepth = parameters.depth * 0.5;
			return {
				positions: [-halfWidth, 0, -halfDepth, -halfWidth, 0, halfDepth, halfWidth, 0, halfDepth, halfWidth, 0, -halfDepth],
				normals: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
				indices: [0, 1, 2, 0, 2, 3],
				uvs: [0, 0, 0, 1, 1, 1, 1, 0],
			};
		}
		case "wedge": {
			return createWedgeGeometry(parameters.width, parameters.height, parameters.depth);
		}
		case "prism": {
			return createPrismGeometry(parameters.width, parameters.height, parameters.depth);
		}
		case "pyramid": {
			return createPyramidGeometry(parameters.width, parameters.height, parameters.depth);
		}
		case "stairs": {
			return createStairsGeometry(parameters.width, parameters.height, parameters.depth, parameters.stepCount);
		}
		case "doorway": {
			return createDoorwayGeometry(parameters.width, parameters.height, parameters.depth, parameters.openingWidth, parameters.openingHeight, parameters.openingBottom, parameters.archHeight, parameters.archSegments);
		}
		default: {
			return createBoxGeometry(parameters.width, parameters.height, parameters.depth);
		}
	}
}

//==============================================================================
// 선형 색 하나를 그리기 꼴의 sRGB 색으로. (툰의 틴트와 빛남 색, 렌더러가 색 공간의 곡선으로 되돌린다)
//==============================================================================
function encodeColorChannel(value, colorSpace) {
	const amount = System.Math.max(0, value);
	if (colorSpace !== ColorSpace.linear) {
		return System.Math.pow(amount, 1 / 2.2);
	}
	return amount <= 0.0031308 ? amount * 12.92 : 1.055 * System.Math.pow(amount, 1 / 2.4) - 0.055;
}

//==============================================================================
// 선형 색을 화면 색으로. (후처리 없이 화면에 바로 그릴 때의 바탕색)
//==============================================================================
/**
 * @param { Array<number> } color - 선형 [r, g, b].
 * @param { string } colorSpace - ColorSpace.
 * @returns { Array<number> } [r, g, b] 0 ~ 1.
 */
export function encodeDisplayColor(color, colorSpace) {
	return color.map((value) => System.Math.min(1, encodeColorChannel(value, colorSpace)));
}

//==============================================================================
// 모형 파일의 재질을 툰의 그리기 꼴로. (바탕색, 바탕 그림, 노멀 맵, 빛남, 면과 알파)
//==============================================================================
/**
 * @param { object } gltfMaterial - glTF 재질. (주지 않은 프리미티브는 빈 객체)
 * @param { object } textures - { baseColorTexture, normalTexture, emissiveTexture } 가운데 있는 것.
 * @param { string } colorSpace - ColorSpace.
 * @returns { object } 그리기 꼴.
 */
export function readFollowedToonOptions(gltfMaterial, textures, colorSpace) {
	const pbrMetallicRoughness = isGiven(gltfMaterial.pbrMetallicRoughness) ? gltfMaterial.pbrMetallicRoughness : {};
	const baseColor = readValue(pbrMetallicRoughness, "baseColorFactor", [1, 1, 1, 1]);
	const emissiveFactor = readValue(gltfMaterial, "emissiveFactor", [0, 0, 0]);
	const { indexStart, indexCount, hasOutline, ...surfaceOptions } = createSurfaceDrawOptions(gltfMaterial, 0, 0);
	const options = { ...surfaceOptions, ...textures };
	if (baseColor[0] !== 1 || baseColor[1] !== 1 || baseColor[2] !== 1) {
		options.tintColor = [encodeColorChannel(baseColor[0], colorSpace), encodeColorChannel(baseColor[1], colorSpace), encodeColorChannel(baseColor[2], colorSpace), 1];
	}
	if (emissiveFactor.some((value) => value > 0)) {
		options.emissiveColor = emissiveFactor.map((value) => encodeColorChannel(value, colorSpace));
	}
	if (textures.normalTexture !== undefined && isGiven(gltfMaterial.normalTexture.scale)) {
		options.normalScale = gltfMaterial.normalTexture.scale;
	}
	return options;
}

//==============================================================================
// 그리기 꼴의 칸 풀기. (텍스처 칸은 지은 텍스처로, 스텐실은 StencilState 로, 표에 없는 칸은 넘기지 않는다)
//==============================================================================
/**
 * @param { object } settings - 씬 파일의 값.
 * @param { object } table - 아는 칸의 표.
 * @param { Map<string, WebGLTexture> } textures - 칸 이름 → 텍스처.
 * @returns { object } 그리기 꼴.
 */
export function readDrawOptions(settings, table, textures) {
	const options = {};
	for (const name of System.Object.keys(table)) {
		const value = settings[name];
		if (!isGiven(value)) {
			continue;
		}
		if (table[name] === "texture") {
			const texture = textures.get(name);
			if (texture !== undefined) {
				options[name] = texture;
			}
		}
		else if (name === "stencilState") {
			options[name] = new StencilState(readGivenValues(value));
		}
		else {
			options[name] = System.Array.isArray(value) ? value.slice() : value;
		}
	}
	return options;
}

//==============================================================================
// 재질 상태 걸기. (MaterialBase, 적은 칸만)
//==============================================================================
function applyMaterialState(material, settings) {
	for (const name of System.Object.keys(MATERIAL_STATE_TABLE)) {
		const value = settings[name];
		if (!isGiven(value)) {
			continue;
		}
		const setterName = "set" + name[0].toUpperCase() + name.slice(1);
		material[setterName](name === "stencilState" ? new StencilState(readGivenValues(value)) : value);
	}
}

//==============================================================================
// 재질의 값 하나 걸기. (칸 이름 → 세터)
//==============================================================================
function applyMaterialValue(material, name, value) {
	material["set" + name[0].toUpperCase() + name.slice(1)](value);
}

//==============================================================================
// 툰 재질 꺼내기. (그리기 꼴로 줄 수 없는 상태 셋이 같으면 하나를 나눠 쓴다, 툰 재질마다 셰이더 프로그램을 따로 짓기 때문)
//==============================================================================
/**
 * @param { object } settings - 씬 파일의 재질.
 * @param { Map<string, ToonMaterial> } toonMaterialTable - 지어 둔 것. (없으면 지어 넣는다)
 * @returns { ToonMaterial } 툰 재질.
 */
function readToonMaterial(settings, toonMaterialTable) {
	const state = {};
	for (const name of ["depthTest", "receivesIndirect", "receivesFog"]) {
		if (isGiven(settings[name])) {
			state[name] = settings[name];
		}
	}
	const key = System.JSON.stringify(state);
	let toonMaterial = toonMaterialTable.get(key);
	if (toonMaterial === undefined) {
		toonMaterial = new ToonMaterial({ name: "sceneToon" });
		applyMaterialState(toonMaterial, state);
		toonMaterialTable.set(key, toonMaterial);
	}
	return toonMaterial;
}

//==============================================================================
// 재질을 그리기 꼴로 짓기. (씬 파일의 재질 하나, 모형의 재질을 이어받으면 드로어블마다)
// - 툰은 재질의 값을 그리기 꼴로 준다. 그래서 재질과 값이 함께 든 꼴을 돌려준다.
//==============================================================================
/**
 * @param { object } settings - 씬 파일의 재질.
 * @param { Map<string, WebGLTexture> } textures - 칸 이름 → 텍스처.
 * @param { object | null } followed - 이어받을 모형의 재질. ({ litMaterial, gltfMaterial, textures }, 이어받지 않으면 null)
 * @param { string } colorSpace - ColorSpace.
 * @param { Map<string, ToonMaterial> } toonMaterialTable - 나눠 쓰는 툰 재질.
 * @returns { object } 그리기 꼴. (material 이 들어 있다)
 */
export function createMaterialOptions(settings, textures, followed, colorSpace, toonMaterialTable) {
	const type = readMaterialType(settings);
	const table = MATERIAL_TABLE_BY_TYPE[type];
	if (type === "toon") {
		const followedOptions = followed !== null ? readFollowedToonOptions(followed.gltfMaterial, followed.textures, colorSpace) : {};
		return { ...followedOptions, ...readDrawOptions(settings, table, textures), material: readToonMaterial(settings, toonMaterialTable) };
	}
	let material = null;
	if (type === "unlit") {
		material = new UnlitMaterial({ name: settings.name });
		if (followed !== null) {
			applyFollowedUnlit(material, followed);
		}
	}
	else if (type === "skin") {
		const shading = SKIN_SHADING_TABLE[readValue(settings, "shading", "skin")];
		material = followed !== null ? SkinMaterial.createFromLitMaterial(followed.litMaterial, shading) : new SkinMaterial({ name: settings.name, shading: shading });
		applySkinValues(material, settings, textures);
	}
	else {
		material = followed !== null ? followed.litMaterial.createInstance() : new LitMaterial({ name: settings.name });
	}
	for (const name of System.Object.keys(type === "unlit" ? table : MATERIAL_TABLE_BY_TYPE.lit)) {
		const value = settings[name];
		if (!isGiven(value)) {
			continue;
		}
		if (table[name] === "texture") {
			const texture = textures.get(name);
			if (texture !== undefined) {
				applyMaterialValue(material, name, texture);
			}
		}
		else {
			applyMaterialValue(material, name, value);
		}
	}
	applyMaterialState(material, settings);
	return { material: material };
}

//==============================================================================
// 모형의 재질을 Unlit 으로 이어받기. (바탕색, 바탕 그림, 면과 알파)
//==============================================================================
function applyFollowedUnlit(material, followed) {
	const litMaterial = followed.litMaterial;
	material.setBaseColorFactor(litMaterial.getBaseColorFactor().slice());
	material.setOpacity(litMaterial.getOpacity());
	material.setCullMode(litMaterial.getCullMode());
	material.setBlendMode(litMaterial.getBlendMode());
	material.setAlphaCutoff(litMaterial.readMeshAlphaCutoff());
	if (followed.textures.baseColorTexture !== undefined) {
		material.setBaseColorTexture(followed.textures.baseColorTexture);
	}
}

//==============================================================================
// 피부 재질의 값 걸기. (여럿을 한 번에 받는 세터는 적지 않은 칸을 지금 값으로 채운다)
//==============================================================================
function applySkinValues(material, settings, textures) {
	const readTexture = (name) => {
		const texture = textures.get(name);
		return texture !== undefined ? texture : null;
	};
	if (isGiven(settings.detailTexture)) {
		material.setDetailTexture(readTexture("detailTexture"));
	}
	const detail = material.getDetail();
	material.setDetail(readValue(settings, "detailStrength", detail.detailStrength), readValue(settings, "detailTexelSize", detail.detailTexelSize), readValue(settings, "cavityStrength", detail.cavityStrength));
	if (isGiven(settings.roughnessRange)) {
		material.setRoughnessRange(settings.roughnessRange[0], settings.roughnessRange[1]);
	}
	if (isGiven(settings.specularStrength)) {
		material.setSpecularStrength(settings.specularStrength);
	}
	if (isGiven(settings.sheenStrength)) {
		material.setSheenStrength(settings.sheenStrength);
	}
	if (isGiven(settings.subsurfaceAmount)) {
		material.setSubsurfaceAmount(settings.subsurfaceAmount);
	}
	if (isGiven(settings.microTexture)) {
		material.setMicroTexture(readTexture("microTexture"));
	}
	const microDetail = material.getMicroDetail();
	material.setMicroDetail(readValue(settings, "microTiling", microDetail.microTiling), readValue(settings, "microStrength", microDetail.microStrength));
	if (isGiven(settings.irisColorTexture) || isGiven(settings.irisNormalTexture)) {
		material.setIrisTextures(readTexture("irisColorTexture"), readTexture("irisNormalTexture"));
	}
	if (isGiven(settings.hairTangentTexture)) {
		material.setHairTangentTexture(readTexture("hairTangentTexture"));
	}
	if (isGiven(settings.hairSwayAmplitude) || isGiven(settings.hairSwayFrequency)) {
		material.setHairSway(readValue(settings, "hairSwayAmplitude", 0), readValue(settings, "hairSwayFrequency", undefined));
	}
	if (isGiven(settings.eyeParameters)) {
		const eyeParameters = { ...material.getEyeParameters(), ...readGivenValues(settings.eyeParameters) };
		material.setEyeParameters(eyeParameters.irisRadius, eyeParameters.pupilRadius, eyeParameters.irisDepth);
	}
	if (isGiven(settings.eyeClosure)) {
		material.setEyeClosure(settings.eyeClosure);
	}
	if (isGiven(settings.hairParameters)) {
		const hairParameters = { ...material.getHairParameters(), ...readGivenValues(settings.hairParameters) };
		material.setHairParameters(hairParameters.specularShift, hairParameters.specularPower, hairParameters.specularIntensity, hairParameters.rootShade);
	}
	if (isGiven(settings.isHairFringeUsed)) {
		material.setHairFringe(settings.isHairFringeUsed);
	}
}

//==============================================================================
// 재질의 텍스처 칸 목록. (칸 이름, 파일, 올리는 꼴)
//==============================================================================
/**
 * @param { object } settings - 씬 파일의 재질.
 * @returns { Array<{ name: string, file: string, options: object }> } 텍스처마다 하나.
 */
export function readMaterialTextureEntries(settings) {
	const table = MATERIAL_TABLE_BY_TYPE[readMaterialType(settings)];
	const entryList = [];
	for (const name of System.Object.keys(table)) {
		const value = settings[name];
		if (table[name] !== "texture" || !isGiven(value)) {
			continue;
		}
		const isPath = typeof value === "string";
		const options = isPath ? {} : readGivenValues(value);
		delete options.file;
		entryList.push({ name: name, file: isPath ? value : value.file, options: { ...options, isColorData: !isDataTextureName(name) } });
	}
	return entryList;
}
