//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { LitMaterial } from "./litmaterial.js";
import { ToonMaterial } from "./toon/toonmaterial.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 지형 텍스처의 유닛. (재질 텍스처 유닛 8 ~ 15 의 뒤 네 칸, 그리기의 textures 는 앞에서부터 쓴다)
const WEIGHT_TEXTURE_UNIT = 12;
const NORMAL_TEXTURE_UNIT = 13;
const COLOR_TEXTURE_UNIT = 14;
const DETAIL_TEXTURE_UNIT = 15;
const DEFAULT_HEIGHT_TRANSITION = 0.2;
const DEFAULT_TRIPLANAR_SHARPNESS = 4;


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 지형 재질의 유니폼 조각 짓기. (켜지 않은 기능의 유니폼과 함수는 넣지 않는다)
//==============================================================================
/**
 * @param { number } layerCount 레이어 수.
 * @param { boolean } isTriplanar 세 방향 입히기.
 * @param { boolean } isHeightBlended 높이 기준 섞기.
 * @returns { string } GLSL.
 * @private
 */
export function readTerrainUniformChunk(layerCount, isTriplanar, isHeightBlended) {
	const readPlane = (texture, plane) => `textureGrad(${texture}, vec3(${plane} * scale, float(layer)), ${plane.replace("terrainPosition", "terrainPositionDx")} * scale, ${plane.replace("terrainPosition", "terrainPositionDy")} * scale)`;
	const planar = "terrainPosition.xz";
	// 옆면의 그림은 위쪽이 +y 라 세로를 뒤집는다.
	const readSide = (texture, axis) => `textureGrad(${texture}, vec3(terrainPosition.${axis}y * sideScale, float(layer)), terrainPositionDx.${axis}y * sideScale, terrainPositionDy.${axis}y * sideScale)`;
	const colorBody = isTriplanar
		? `	vec2 sideScale = vec2(scale, -scale);
	vec4 texel = vec4(0.0);
	if (terrainAxisWeights.x > 0.0) {
		texel += ${readSide("terrainColorTexture", "z")} * terrainAxisWeights.x;
	}
	if (terrainAxisWeights.y > 0.0) {
		texel += ${readPlane("terrainColorTexture", planar)} * terrainAxisWeights.y;
	}
	if (terrainAxisWeights.z > 0.0) {
		texel += ${readSide("terrainColorTexture", "x")} * terrainAxisWeights.z;
	}
`
		: `	vec4 texel = ${readPlane("terrainColorTexture", planar)};
`;
	const detailBody = isTriplanar
		? `	vec2 sideScale = vec2(scale, -scale);
	if (terrainAxisWeights.x > 0.0) {
		vec4 texel = ${readSide("terrainDetailTexture", "z")};
		vec3 slope = readTerrainSlope(texel.xy, terrainLayerSettings[layer].y);
		detailNormal += vec3(0.0, slope.y, slope.x) * (terrainAxisWeights.x * weight);
		detailHeight += slope.z * terrainAxisWeights.x * weight;
		roughnessOcclusion += texel.zw * terrainAxisWeights.x;
	}
	if (terrainAxisWeights.y > 0.0) {
		vec4 texel = ${readPlane("terrainDetailTexture", planar)};
		vec3 slope = readTerrainSlope(texel.xy, terrainLayerSettings[layer].y);
		detailNormal += vec3(slope.x, 0.0, -slope.y) * (terrainAxisWeights.y * weight);
		detailHeight += slope.z * terrainAxisWeights.y * weight;
		roughnessOcclusion += texel.zw * terrainAxisWeights.y;
	}
	if (terrainAxisWeights.z > 0.0) {
		vec4 texel = ${readSide("terrainDetailTexture", "x")};
		vec3 slope = readTerrainSlope(texel.xy, terrainLayerSettings[layer].y);
		detailNormal += vec3(slope.x, slope.y, 0.0) * (terrainAxisWeights.z * weight);
		detailHeight += slope.z * terrainAxisWeights.z * weight;
		roughnessOcclusion += texel.zw * terrainAxisWeights.z;
	}
`
		: `	vec4 texel = ${readPlane("terrainDetailTexture", planar)};
	vec3 slope = readTerrainSlope(texel.xy, terrainLayerSettings[layer].y);
	detailNormal += (terrainTangent * slope.x + terrainBitangent * slope.y) * weight;
	detailHeight += slope.z * weight;
	roughnessOcclusion = texel.zw;
`;
	return `uniform highp sampler2DArray terrainWeightTexture;
uniform highp sampler2D terrainNormalTexture;
uniform highp sampler2DArray terrainColorTexture;
uniform highp sampler2DArray terrainDetailTexture;
uniform vec4 terrainMapTransform;
uniform vec4 terrainSliceMask;
uniform vec4 terrainLayerColors[${layerCount}];
uniform vec4 terrainLayerSettings[${layerCount}];
${isHeightBlended ? "uniform float terrainHeightTransition;\n" : ""}${isTriplanar ? "uniform float terrainTriplanarSharpness;\nvec3 terrainAxisWeights;\n" : "vec3 terrainTangent;\nvec3 terrainBitangent;\n"}vec3 terrainPosition;
vec3 terrainPositionDx;
vec3 terrainPositionDy;
vec4 readTerrainColor(int layer) {
	float scale = terrainLayerSettings[layer].x;
${colorBody}#ifndef VANILLA_COLOR_SPACE_LINEAR
	texel.rgb = toLinear(texel.rgb);
#endif
	return vec4(texel.rgb * terrainLayerColors[layer].rgb, texel.a);
}
vec3 readTerrainSlope(vec2 encoded, float normalScale) {
	vec2 slope = (encoded * 255.0 - 128.0) / 127.0;
	return vec3(slope * normalScale, sqrt(max(1.0 - dot(slope, slope), 0.0)));
}
void addTerrainDetail(int layer, float weight, inout vec3 detailNormal, inout float detailHeight, inout vec3 materialValues) {
	float scale = terrainLayerSettings[layer].x;
	vec2 roughnessOcclusion = vec2(0.0);
${detailBody}	materialValues += vec3(roughnessOcclusion.x * terrainLayerColors[layer].w, roughnessOcclusion.y, terrainLayerSettings[layer].z) * weight;
}
`;
}

//==============================================================================
// 지형 재질의 표면 조각 짓기. (레이어마다의 줄을 펼쳐 적는다, 반복문이 없다)
// - 무게가 거의 0 인 레이어는 그림을 읽지 않는다. 그래서 밉 단계를 정하는 기울기를 갈래 밖에서 미리 구해 textureGrad 로 읽는다.
// - 노멀: 지형의 노멀 그림(가장 고운 단계)에 레이어의 노멀 그림을 기울기로 더한다.
//==============================================================================
/**
 * @param { number } layerCount 레이어 수.
 * @param { boolean } isTriplanar 세 방향 입히기.
 * @param { boolean } isHeightBlended 높이 기준 섞기.
 * @param { boolean } isToon 툰 표면인지.
 * @returns { string } GLSL.
 * @private
 */
export function readTerrainSurfaceChunk(layerCount, isTriplanar, isHeightBlended, isToon) {
	const sliceCount = System.Math.ceil(layerCount / 4);
	const layers = [];
	for (let layer = 0; layer < layerCount; ++layer) {
		layers.push({ index: layer, weight: "weights" + System.Math.floor(layer / 4) + "." + "xyzw"[layer % 4] });
	}
	const slices = System.Array.from({ length: sliceCount }, (value, slice) => slice);
	let text = isToon ? "void applySurface(inout ToonSurface surface) {\n" : "void applySurface(inout Surface surface) {\n";
	text += `	terrainPosition = surface.localPosition;
	terrainPositionDx = dFdx(terrainPosition);
	terrainPositionDy = dFdy(terrainPosition);
	vec2 mapUv = terrainPosition.xz * terrainMapTransform.xy;
	vec2 groundSlope = texture(terrainNormalTexture, mapUv * terrainMapTransform.z + terrainMapTransform.w).rg;
	vec3 groundNormal = normalize(vec3(groundSlope.x, sqrt(max(1.0 - dot(groundSlope, groundSlope), 0.0)), groundSlope.y));
`;
	if (isTriplanar) {
		text += `	terrainAxisWeights = pow(abs(groundNormal), vec3(terrainTriplanarSharpness));
	terrainAxisWeights = max(terrainAxisWeights / (terrainAxisWeights.x + terrainAxisWeights.y + terrainAxisWeights.z) - 0.02, 0.0);
	terrainAxisWeights /= terrainAxisWeights.x + terrainAxisWeights.y + terrainAxisWeights.z;
`;
	}
	else {
		text += `	terrainTangent = normalize(cross(groundNormal, vec3(0.0, 0.0, 1.0)));
	terrainBitangent = cross(groundNormal, terrainTangent);
`;
	}
	for (const slice of slices) {
		text += `	vec4 weights${slice} = texture(terrainWeightTexture, vec3(mapUv, ${slice}.0)) * terrainSliceMask.${"xyzw"[slice]};\n`;
	}
	// 마지막 장의 없는 레이어는 세지 않는다.
	const readSum = (name) => slices.map((slice) => {
		const count = System.Math.min(layerCount - slice * 4, 4);
		return `dot(${name}${slice}, vec4(1.0${", 1.0".repeat(count - 1)}${", 0.0".repeat(4 - count)}))`;
	}).join(" + ");
	const threshold = "0.003";
	text += `	vec3 baseColor = vec3(0.0);
	vec3 detailNormal = vec3(0.0);
	float detailHeight = 0.0;
	vec3 materialValues = vec3(0.0);
`;
	if (isHeightBlended) {
		// 높이 x 무게가 가장 큰 레이어에서 섞는 폭 안에 든 레이어만 남긴다.
		for (const { index, weight } of layers) {
			text += `	vec4 color${index} = vec4(0.0);
	if (${weight} > ${threshold}) {
		color${index} = readTerrainColor(${index});
	}
`;
		}
		text += "	float highest = 0.0;\n";
		for (const { index, weight } of layers) {
			text += `	highest = max(highest, color${index}.a * ${weight});\n`;
		}
		text += "	float lowest = highest - terrainHeightTransition;\n";
		for (const { index, weight } of layers) {
			text += `	${weight} *= max(color${index}.a * ${weight} - lowest, 0.0);\n`;
		}
	}
	text += `	float weightSum = max(${readSum("weights")}, 0.000001);\n`;
	for (const slice of slices) {
		text += `	weights${slice} /= weightSum;\n`;
	}
	for (const { index, weight } of layers) {
		text += `	if (${weight} > ${threshold}) {
		baseColor += ${isHeightBlended ? "color" + index : "readTerrainColor(" + index + ")"}.rgb * ${weight};
		addTerrainDetail(${index}, ${weight}, detailNormal, detailHeight, materialValues);
	}
`;
	}
	text += "	surface.normal = normalize(detailNormal + groundNormal * detailHeight);\n";
	if (isToon) {
		text += `#ifdef VANILLA_COLOR_SPACE_LINEAR
	surface.baseColor *= baseColor;
#else
	surface.baseColor *= pow(max(baseColor, vec3(0.0)), vec3(1.0 / 2.2));
#endif
}
`;
	}
	else {
		text += `	surface.geometryNormal = groundNormal;
	surface.baseColor *= baseColor;
	surface.roughness *= materialValues.x;
	surface.occlusion *= materialValues.y;
	surface.metallic = clamp(surface.metallic + materialValues.z, 0.0, 1.0);
}
`;
	}
	return text;
}


//==============================================================================
// 지형 재질의 값과 묶기. (PBR 과 툰 재질이 하나씩 든다)
//==============================================================================
/** @private */
class TerrainShading {
	/** @type { TerrainLayerSet } */ layerSet;
	/** @type { boolean } */ isTriplanar;
	/** @type { boolean } */ isHeightBlended;
	/** @type { number } */ heightTransition;
	/** @type { number } */ triplanarSharpness;
	/** @type { number } */ version; // 섞는 폭 같은 재질 쪽 값이 바뀔 때마다 오른다.
	/** @type { WeakMap<object, object> } */ uploadedMap; // 프로그램마다 올린 값의 차례.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @param { TerrainLayerSet } layerSet 레이어 묶음.
	 * @param { object } options 재질 값.
	 */
	constructor(layerSet, options) {
		this.layerSet = layerSet;
		this.isTriplanar = options.isTriplanar === true;
		this.isHeightBlended = options.isHeightBlended === true;
		this.heightTransition = DEFAULT_HEIGHT_TRANSITION;
		this.triplanarSharpness = DEFAULT_TRIPLANAR_SHARPNESS;
		this.version = 0;
		this.uploadedMap = new System.WeakMap();
		this.setHeightTransition(options.heightTransition);
		this.setTriplanarSharpness(options.triplanarSharpness);
	}

	//==============================================================================
	// 섞는 폭 바꾸기.
	//==============================================================================
	/**
	 * @param { number | undefined } heightTransition 0 ~ 1.
	 */
	setHeightTransition(heightTransition) {
		if (heightTransition >= 0 && heightTransition < System.Infinity) {
			this.heightTransition = System.Math.max(System.Math.min(heightTransition, 1), 0.001);
			this.version += 1;
		}
	}

	//==============================================================================
	// 세 방향이 갈리는 날카로움 바꾸기.
	//==============================================================================
	/**
	 * @param { number | undefined } triplanarSharpness 1 ~ 16.
	 */
	setTriplanarSharpness(triplanarSharpness) {
		if (triplanarSharpness >= 0 && triplanarSharpness < System.Infinity) {
			this.triplanarSharpness = System.Math.max(1, System.Math.min(triplanarSharpness, 16));
			this.version += 1;
		}
	}

	//==============================================================================
	// 지형과 레이어의 텍스처와 유니폼 걸기. (값은 프로그램마다 바뀐 때만 올린다)
	//==============================================================================
	/**
	 * @param { Terrain3D } terrain 그리는 지형.
	 * @param { WebGL2RenderingContext } webGL2RenderingContext GL 컨텍스트.
	 * @param { object } shaderProgram 지금 쓰는 프로그램.
	 */
	bind(terrain, webGL2RenderingContext, shaderProgram) {
		const layerSet = this.layerSet;
		layerSet.prepareTextures();
		for (const [unit, target, texture] of [
			[WEIGHT_TEXTURE_UNIT, webGL2RenderingContext.TEXTURE_2D_ARRAY, terrain.getWeightTexture()],
			[NORMAL_TEXTURE_UNIT, webGL2RenderingContext.TEXTURE_2D, terrain.getNormalTexture()],
			[COLOR_TEXTURE_UNIT, webGL2RenderingContext.TEXTURE_2D_ARRAY, layerSet.getColorTexture()],
			[DETAIL_TEXTURE_UNIT, webGL2RenderingContext.TEXTURE_2D_ARRAY, layerSet.getDetailTexture()],
		]) {
			webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0 + unit);
			webGL2RenderingContext.bindTexture(target, texture);
		}
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
		let uploaded = this.uploadedMap.get(shaderProgram);
		if (uploaded === undefined) {
			uploaded = { layerVersion: 0, version: -1, terrain: null, terrainLayerCount: 0 };
			this.uploadedMap.set(shaderProgram, uploaded);
			webGL2RenderingContext.uniform1i(shaderProgram.getUniformLocation("terrainWeightTexture"), WEIGHT_TEXTURE_UNIT);
			webGL2RenderingContext.uniform1i(shaderProgram.getUniformLocation("terrainNormalTexture"), NORMAL_TEXTURE_UNIT);
			webGL2RenderingContext.uniform1i(shaderProgram.getUniformLocation("terrainColorTexture"), COLOR_TEXTURE_UNIT);
			webGL2RenderingContext.uniform1i(shaderProgram.getUniformLocation("terrainDetailTexture"), DETAIL_TEXTURE_UNIT);
		}
		if (uploaded.terrain !== terrain || uploaded.terrainLayerCount !== terrain.getLayerCount()) {
			uploaded.terrain = terrain;
			uploaded.terrainLayerCount = terrain.getLayerCount();
			const sliceCount = System.Math.ceil(terrain.getLayerCount() / 4);
			webGL2RenderingContext.uniform4fv(shaderProgram.getUniformLocation("terrainMapTransform"), terrain.readMapTransform());
			webGL2RenderingContext.uniform4f(shaderProgram.getUniformLocation("terrainSliceMask"), 1, sliceCount > 1 ? 1 : 0, sliceCount > 2 ? 1 : 0, sliceCount > 3 ? 1 : 0);
		}
		if (uploaded.layerVersion !== layerSet.getVersion()) {
			uploaded.layerVersion = layerSet.getVersion();
			webGL2RenderingContext.uniform4fv(shaderProgram.getUniformLocation("terrainLayerColors[0]"), layerSet.readLayerColors());
			webGL2RenderingContext.uniform4fv(shaderProgram.getUniformLocation("terrainLayerSettings[0]"), layerSet.readLayerSettings());
		}
		if (uploaded.version !== this.version) {
			uploaded.version = this.version;
			if (this.isHeightBlended) {
				webGL2RenderingContext.uniform1f(shaderProgram.getUniformLocation("terrainHeightTransition"), this.heightTransition);
			}
			if (this.isTriplanar) {
				webGL2RenderingContext.uniform1f(shaderProgram.getUniformLocation("terrainTriplanarSharpness"), this.triplanarSharpness);
			}
		}
	}
}


//==============================================================================
// 지형의 PBR 재질. (레이어 묶음을 무게 그림으로 섞는 LitMaterial, 유니티 URP TerrainLit 자리)
// - Terrain3D.setMaterial 에 준다. 여러 지형이 하나를 나눠 쓴다. 지형이 아닌 메시에는 쓰지 않는다.
// - 해와 점광, 그림자, 안개, 환경빛과 반사, 모서리 어둠은 LitMaterial 과 같다. LitMaterial 의 baseColorFactor 와 roughnessFactor 는 섞은 값에 곱하고, metallicFactor 와 emissiveFactor 는 더한다.
// - isHeightBlended: 레이어의 높이 그림으로 섞는다. 돌 틈에 흙이 남는 것처럼 낮은 데부터 덮인다. heightTransition(기본 0.2)이 섞이는 폭이다.
// - isTriplanar: 가파른 면에 그림을 세 방향에서 입혀 늘어나지 않게 한다. triplanarSharpness(기본 4)가 클수록 방향이 또렷이 갈린다. 비탈에서 텍스처를 더 읽어 무겁다.
//   두 기능은 지을 때 정하고 바꾸지 않는다. 끈 기능은 셰이더에 들지 않는다.
// - 텍스처는 네 칸(무게, 지형 노멀, 레이어 색, 레이어 노멀)을 쓴다. 레이어가 늘어도 같다.
//==============================================================================
/**
 * @example <caption>풀과 바위를 칠한 언덕</caption>
 * import { Terrain3D, TerrainData, TerrainLayerSet, TerrainMaterial, ToonRenderer, DrawQueue3D, Camera3D, Vector3 } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const layerSet = new TerrainLayerSet(renderer, { layerCount: 2, textureSize: 4 });
 * layerSet.setLayer(0, { color: [0.1, 0.3, 0.05], roughness: 0.9 });
 * layerSet.setLayer(1, { color: [0.4, 0.35, 0.3], roughness: 0.7 });
 * const terrainData = TerrainData.create({ resolution: 65, width: 64, depth: 64, layerCount: 2 });
 * terrainData.raiseHeights({ x: 32, z: 32, radius: 20, strength: 8 });
 * terrainData.paintLayer({ x: 32, z: 32, radius: 10 }, 1);
 * const terrain = new Terrain3D(renderer, terrainData, { material: new TerrainMaterial(layerSet, { isTriplanar: true }) });
 * const camera = new Camera3D();
 * camera.setPerspective(Math.PI / 3, 0.1, 500);
 * camera.lookAt(Vector3.create(32, 30, 80), Vector3.create(32, 0, 32), Vector3.up());
 * const drawQueue = new DrawQueue3D();
 * terrain.addToDrawQueue(drawQueue, camera, 150);
 * drawQueue.draw(renderer, camera);
 */
export class TerrainMaterial extends LitMaterial {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { TerrainShading } */ #shading;

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { TerrainLayerSet } layerSet 레이어 묶음. (재질이 쥐고 읽는다, 지우지는 않는다)
	 * @param { object } [options] 재질 값. (LitMaterial 의 것에 더해 { isTriplanar = false, isHeightBlended = false, heightTransition = 0.2 (0 ~ 1), triplanarSharpness = 4 (1 ~ 16) }, uniformChunk 와 surfaceChunk 는 지형이 쓰니 받지 않는다)
	 */
	constructor(layerSet, options = {}) {
		const isTriplanar = options.isTriplanar === true;
		const isHeightBlended = options.isHeightBlended === true;
		super(System.Object.assign({}, options, {
			uniformChunk: readTerrainUniformChunk(layerSet.getLayerCount(), isTriplanar, isHeightBlended),
			surfaceChunk: readTerrainSurfaceChunk(layerSet.getLayerCount(), isTriplanar, isHeightBlended, false),
		}));

		this.#shading = new TerrainShading(layerSet, options);
	}

	//==============================================================================
	// 머티리얼 사본 만들기. (레이어 묶음은 나눠 쓰고 값은 갈라진다)
	//==============================================================================
	/**
	 * @override
	 * @returns { TerrainMaterial } 사본.
	 */
	createInstance() {
		const shading = this.#shading;
		const material = new TerrainMaterial(shading.layerSet, { isTriplanar: shading.isTriplanar, isHeightBlended: shading.isHeightBlended, heightTransition: shading.heightTransition, triplanarSharpness: shading.triplanarSharpness });
		material.copyLitMaterialFrom(this);
		return material;
	}

	//==============================================================================
	// 레이어 묶음 반환.
	//==============================================================================
	/**
	 * @returns { TerrainLayerSet } 레이어 묶음.
	 */
	getLayerSet() {
		return this.#shading.layerSet;
	}

	//==============================================================================
	// 높이 기준 섞기의 폭 바꾸기. (isHeightBlended 로 지은 재질만 쓴다)
	//==============================================================================
	/**
	 * @param { number } heightTransition 폭. (0 ~ 1, 작을수록 경계가 또렷하다, 수가 아니거나 음수면 무시한다)
	 */
	setHeightTransition(heightTransition) {
		this.#shading.setHeightTransition(heightTransition);
	}

	//==============================================================================
	// 높이 기준 섞기의 폭 반환.
	//==============================================================================
	/**
	 * @returns { number } 폭.
	 */
	getHeightTransition() {
		return this.#shading.heightTransition;
	}

	//==============================================================================
	// 세 방향이 갈리는 날카로움 바꾸기. (isTriplanar 로 지은 재질만 쓴다)
	//==============================================================================
	/**
	 * @param { number } triplanarSharpness 날카로움. (1 ~ 16, 수가 아니거나 음수면 무시한다)
	 */
	setTriplanarSharpness(triplanarSharpness) {
		this.#shading.setTriplanarSharpness(triplanarSharpness);
	}

	//==============================================================================
	// 세 방향이 갈리는 날카로움 반환.
	//==============================================================================
	/**
	 * @returns { number } 날카로움.
	 */
	getTriplanarSharpness() {
		return this.#shading.triplanarSharpness;
	}

	//==============================================================================
	// 지형과 레이어의 텍스처와 유니폼 걸기. (Terrain3D 가 조각을 그릴 때 부른다)
	//==============================================================================
	/**
	 * @param { Terrain3D } terrain 그리는 지형.
	 * @param { WebGL2RenderingContext } webGL2RenderingContext GL 컨텍스트.
	 * @param { object } shaderProgram 지금 쓰는 프로그램.
	 * @private
	 */
	bindTerrain(terrain, webGL2RenderingContext, shaderProgram) {
		this.#shading.bind(terrain, webGL2RenderingContext, shaderProgram);
	}
}


//==============================================================================
// 지형의 툰 재질. (레이어의 색과 노멀을 툰 빛으로 그린다, 거칠기와 금속과 가려짐은 쓰지 않는다)
// - 섞기와 세 방향 입히기는 TerrainMaterial 과 같다. 그늘 램프, 림 같은 툰의 값은 Terrain3D.setDrawOption 으로 준다.
//==============================================================================
/**
 * @example <caption>같은 레이어를 툰으로</caption>
 * import { Terrain3D, TerrainData, TerrainLayerSet, TerrainToonMaterial, ToonRenderer } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const layerSet = new TerrainLayerSet(renderer, { textureSize: 4 });
 * layerSet.setLayer(0, { color: [0.2, 0.5, 0.1] });
 * const terrain = new Terrain3D(renderer, TerrainData.create({ resolution: 33 }), { material: new TerrainToonMaterial(layerSet) });
 * console.log(terrain.getMaterial().getLayerSet() === layerSet);
 */
export class TerrainToonMaterial extends ToonMaterial {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { TerrainShading } */ #shading;

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { TerrainLayerSet } layerSet 레이어 묶음. (재질이 쥐고 읽는다, 지우지는 않는다)
	 * @param { object } [options] 재질 값. ({ name, lightChunk, isTriplanar = false, isHeightBlended = false, heightTransition = 0.2 (0 ~ 1), triplanarSharpness = 4 (1 ~ 16) })
	 */
	constructor(layerSet, options = {}) {
		const isTriplanar = options.isTriplanar === true;
		const isHeightBlended = options.isHeightBlended === true;
		super({
			name: options.name,
			lightChunk: options.lightChunk,
			uniformChunk: readTerrainUniformChunk(layerSet.getLayerCount(), isTriplanar, isHeightBlended),
			surfaceChunk: readTerrainSurfaceChunk(layerSet.getLayerCount(), isTriplanar, isHeightBlended, true),
		});

		this.#shading = new TerrainShading(layerSet, options);
	}

	//==============================================================================
	// 레이어 묶음 반환.
	//==============================================================================
	/**
	 * @returns { TerrainLayerSet } 레이어 묶음.
	 */
	getLayerSet() {
		return this.#shading.layerSet;
	}

	//==============================================================================
	// 높이 기준 섞기의 폭 바꾸기. (isHeightBlended 로 지은 재질만 쓴다)
	//==============================================================================
	/**
	 * @param { number } heightTransition 폭. (0 ~ 1, 작을수록 경계가 또렷하다, 수가 아니거나 음수면 무시한다)
	 */
	setHeightTransition(heightTransition) {
		this.#shading.setHeightTransition(heightTransition);
	}

	//==============================================================================
	// 높이 기준 섞기의 폭 반환.
	//==============================================================================
	/**
	 * @returns { number } 폭.
	 */
	getHeightTransition() {
		return this.#shading.heightTransition;
	}

	//==============================================================================
	// 세 방향이 갈리는 날카로움 바꾸기. (isTriplanar 로 지은 재질만 쓴다)
	//==============================================================================
	/**
	 * @param { number } triplanarSharpness 날카로움. (1 ~ 16, 수가 아니거나 음수면 무시한다)
	 */
	setTriplanarSharpness(triplanarSharpness) {
		this.#shading.setTriplanarSharpness(triplanarSharpness);
	}

	//==============================================================================
	// 세 방향이 갈리는 날카로움 반환.
	//==============================================================================
	/**
	 * @returns { number } 날카로움.
	 */
	getTriplanarSharpness() {
		return this.#shading.triplanarSharpness;
	}

	//==============================================================================
	// 지형과 레이어의 텍스처와 유니폼 걸기. (Terrain3D 가 조각을 그릴 때 부른다)
	//==============================================================================
	/**
	 * @param { Terrain3D } terrain 그리는 지형.
	 * @param { WebGL2RenderingContext } webGL2RenderingContext GL 컨텍스트.
	 * @param { object } shaderProgram 지금 쓰는 프로그램.
	 * @private
	 */
	bindTerrain(terrain, webGL2RenderingContext, shaderProgram) {
		this.#shading.bind(terrain, webGL2RenderingContext, shaderProgram);
	}
}
