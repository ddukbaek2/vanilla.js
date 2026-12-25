//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { Vector3 } from "../base/vector3.js";
import { ColorSpace, readEngineColorSpace } from "../core/graphic/colorspace.js";
import { LightBakeMode } from "./lightenvironment.js";
import { CullMode, readDrawCullMode } from "./materialbase.js";
import { VERTEX_FLOAT_COUNT } from "./toon/meshbuilder.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 자료(JSON)의 꼴 이름과 판.
const LIGHT_BAKE_SCENE_KIND = "lightBakeScene";
const LIGHT_BAKE_SCENE_VERSION = 1;

// 자료에 적는 유효 숫자. (32 비트 실수가 읽은 뒤에도 비트까지 같다)
const JSON_SIGNIFICANT_DIGIT_COUNT = 9;


//==============================================================================
// 실수 배열을 자료에 적을 수로. (32 비트 실수의 자리만 남긴다)
//==============================================================================
/**
 * @param { ArrayLike<number> } values - 수.
 * @returns { Array<number> } 유효 숫자 아홉의 수.
 */
function readJsonNumbers(values) {
	return System.Array.from(values, (value) => System.Number(value.toPrecision(JSON_SIGNIFICANT_DIGIT_COUNT)));
}


//==============================================================================
// 구울 장면. (정적 물체와 빛을 모아 굽는 도구 tools/lightbaker 의 들어가는 자료 JSON 을 쓴다, 유니티의 Contribute GI 물체와 Lighting Settings 자리)
// - 물체는 isLightmapStatic 을 켠 것만 든다. (그리기 꼴을 그대로 주면 된다) 들지 않은 물체는 빛을 막지도 튕기지도 않는다.
// - 모형은 MeshBuilder.readArrays 의 배열이나 glTF 파일(.glb)이다. 두 번째 UV 가 없으면 도구가 펼친다.
// - 재질은 LitMaterial 의 바탕색, 금속, 거칠기, 빛남을 읽는다. 툰은 바탕색을 그대로 튕긴다. 텍스처는 GPU 에서 되읽지 않으니 파일 이름으로 준다. (baseColorTextureFile, emissiveTextureFile)
// - 매끈하게 이어진 면을 라이트맵 UV 조각 둘이 나눠 가진 모서리는 도구가 밝기를 맞춘다. 물체마다 stitchesLightmapSeams 로 끈다. (유니티의 Stitch Seams)
// - 빛은 LightEnvironment 에서 읽는다. LightBakeMode.realtime 인 빛은 굽지 않는다. 환경맵은 구면 조화 함수로 옮기고, 또렷한 하늘을 구우려면 .hdr 파일 이름을 준다. (setEnvironmentFile)
// - 빛의 단위는 장면 빛과 같다. 빛 꼴이 ÷π(energyNormalized)면 setEnergyNormalized 를 켠다.
// - 자료의 파일 이름은 자료 파일이 든 폴더에서의 자리다.
//==============================================================================
/**
 * @example <caption>바닥 하나와 등 하나를 구울 자료 쓰기</caption>
 * import { LightBakeScene, LightBakeMode, LightEnvironment, LitMaterial, MeshBuilder, createBoxGeometry, Matrix4 } from "./vanilla.js";
 * const builder = new MeshBuilder();
 * builder.addPart(createBoxGeometry(4, 0.2, 4), Matrix4.createIdentity(), "#ffffff", { hasOutline: false });
 * const lightEnvironment = new LightEnvironment();
 * lightEnvironment.setPointLights([{ position: [0, 2, 0], color: [1, 0.9, 0.7], intensity: 2, bakeMode: LightBakeMode.baked }]);
 * const scene = new LightBakeScene();
 * scene.addMesh("floor", builder.readArrays());
 * scene.addObject("floor", "floor", Matrix4.createIdentity(), { isLightmapStatic: true, material: new LitMaterial() });
 * scene.setLightEnvironment(lightEnvironment);
 * scene.setSettings({ texelsPerUnit: 16, sampleCount: 256, bounceCount: 4 });
 * const description = JSON.parse(scene.toJsonText());
 * if (description.objects.length !== 1 || description.lights.length !== 1) {
 * 	throw new Error("unexpected bake scene");
 * }
 */
export class LightBakeScene extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { Array<object> } */ #meshes;
	/** @private @type { Array<object> } */ #materials;
	/** @private @type { Array<object> } */ #objects;
	/** @private @type { Array<object> } */ #lights;
	/** @private @type { object } */ #environment;
	/** @private @type { object } */ #settings;
	/** @private @type { object | null } */ #lightProbes;
	/** @private @type { boolean } */ #isEnergyNormalized;

	//==============================================================================
	// 생성. (빈 장면, 하늘은 검다)
	//==============================================================================
	/**
	 * @constructor
	 */
	constructor() {
		super();

		this.#meshes = [];
		this.#materials = [];
		this.#objects = [];
		this.#lights = [];
		this.#environment = { skyColor: [0, 0, 0], groundColor: [0, 0, 0] };
		this.#settings = {};
		this.#lightProbes = null;
		this.#isEnergyNormalized = false;
	}

	//==============================================================================
	// 모형 넣기. (물체 여럿이 같은 이름을 나눠 쓴다)
	//==============================================================================
	/**
	 * @param { string } name - 모형 이름. (구운 뒤 LightmapBake.readMeshArrays 에 준다)
	 * @param { object } arrays - MeshBuilder.readArrays 의 꼴. (꼭짓점 색은 엔진의 색 공간대로 선형으로 푼다)
	 */
	addMesh(name, arrays) {
		const vertexCount = arrays.vertexData.length / VERTEX_FLOAT_COUNT;
		const isLinear = readEngineColorSpace() === ColorSpace.linear;
		const readLinear = (value) => {
			if (!isLinear) {
				return System.Math.pow(System.Math.max(value, 0), 2.2);
			}
			return value <= 0.04045 ? System.Math.max(value, 0) / 12.92 : System.Math.pow((value + 0.055) / 1.055, 2.4);
		};
		const positions = [];
		const normals = [];
		const colors = [];
		for (let vertexIndex = 0; vertexIndex < vertexCount; ++vertexIndex) {
			const offset = vertexIndex * VERTEX_FLOAT_COUNT;
			positions.push(arrays.vertexData[offset], arrays.vertexData[offset + 1], arrays.vertexData[offset + 2]);
			normals.push(arrays.vertexData[offset + 3], arrays.vertexData[offset + 4], arrays.vertexData[offset + 5]);
			colors.push(readLinear(arrays.vertexData[offset + 6]), readLinear(arrays.vertexData[offset + 7]), readLinear(arrays.vertexData[offset + 8]));
		}
		const hasPair = (values) => values !== undefined && values !== null && values.length >= vertexCount * 2;
		this.#meshes.push({
			name: name,
			positions: readJsonNumbers(positions),
			normals: readJsonNumbers(normals),
			colors: readJsonNumbers(colors),
			...(hasPair(arrays.uvData) ? { uvs: readJsonNumbers(arrays.uvData.subarray(0, vertexCount * 2)) } : {}),
			...(hasPair(arrays.uv1Data) ? { uv1: readJsonNumbers(arrays.uv1Data.subarray(0, vertexCount * 2)) } : {}),
			indices: System.Array.from(arrays.indexData),
		});
	}

	//==============================================================================
	// glTF 파일을 모형으로 넣기. (도구가 파일에서 모형과 재질과 텍스처를 읽는다, 파일의 정적 노드를 모두 합친 것이 모형 하나다)
	//==============================================================================
	/**
	 * @param { string } name - 모형 이름.
	 * @param { string } fileName - .glb 파일. (자료 파일의 폴더에서의 자리)
	 */
	addMeshFile(name, fileName) {
		this.#meshes.push({ name: name, file: fileName });
	}

	//==============================================================================
	// 물체 넣기. (isLightmapStatic 이 참인 것만 든다)
	//==============================================================================
	/**
	 * @param { string } name - 물체 이름. (구운 뒤 LightmapBake.readDrawOptions 에 준다, 물체마다 다르게)
	 * @param { string } meshName - addMesh 나 addMeshFile 의 이름.
	 * @param { Matrix4 } modelMatrix - 모형 행렬. (월드)
	 * @param { object } [options] - 그리기 꼴. (isLightmapStatic, material, worldOffset 을 읽는다) 굽기에만 쓰는 칸은
	 *   lightmapScale(텍셀 수의 배, 기본 1), receivesLightmap(라이트맵 자리를 받을지, 거짓이면 막고 튕기기만 한다, 기본 참), stitchesLightmapSeams(매끈하게 이어진 면을 UV 조각 둘이 나눠 가진 모서리의 밝기를 맞출지, 유니티의 Stitch Seams, 기본 참), baseColorTextureFile 과 emissiveTextureFile(그림 파일), isDoubleSided(뒷면도 면인지, 기본은 재질의 면 버리기를 끈 것)이다.
	 * @returns { boolean } 들었으면 true.
	 */
	addObject(name, meshName, modelMatrix, options = {}) {
		if (options.isLightmapStatic !== true) {
			return false;
		}
		const elements = System.Array.from(modelMatrix.getElements());
		if (options.worldOffset !== undefined && options.worldOffset !== null) {
			for (let axis = 0; axis < 3; ++axis) {
				elements[12 + axis] += options.worldOffset[axis];
			}
		}
		const material = options.material !== undefined ? options.material : null;
		const mesh = this.#meshes.find((entry) => entry.name === meshName);
		const isFileMaterial = mesh !== undefined && mesh.file !== undefined && material === null;
		this.#objects.push({
			name: name,
			mesh: meshName,
			matrix: elements.map((value) => System.Number(value.toPrecision(15))),
			...(isFileMaterial ? {} : { material: this.#addMaterial(material, options) }),
			lightmapScale: options.lightmapScale !== undefined ? options.lightmapScale : 1,
			receivesLightmap: options.receivesLightmap !== false,
			stitchesLightmapSeams: options.stitchesLightmapSeams !== false,
		});
		return true;
	}

	//==============================================================================
	// 재질의 굽는 값 넣기.
	//==============================================================================
	/**
	 * @param { MaterialBase | null } material - 재질. (null 이나 ToonMaterial 이면 바탕색을 그대로 튕긴다)
	 * @param { object } options - addObject 의 꼴.
	 * @returns { number } 재질 목록의 자리.
	 */
	#addMaterial(material, options) {
		const bakeMaterial = material !== null ? material.readLightBakeMaterial() : { baseColor: [1, 1, 1], emissive: [0, 0, 0], metallic: 0, roughness: 1, model: "lambert" };
		const description = {
			baseColor: readJsonNumbers(bakeMaterial.baseColor),
			emissive: readJsonNumbers(bakeMaterial.emissive),
			metallic: bakeMaterial.metallic,
			roughness: bakeMaterial.roughness,
			model: bakeMaterial.model,
			isDoubleSided: options.isDoubleSided !== undefined ? options.isDoubleSided === true : readDrawCullMode(options) === CullMode.off,
			...(options.baseColorTextureFile !== undefined ? { baseColorTexture: options.baseColorTextureFile } : {}),
			...(options.emissiveTextureFile !== undefined ? { emissiveTexture: options.emissiveTextureFile } : {}),
		};
		const text = System.JSON.stringify(description);
		const index = this.#materials.findIndex((entry) => System.JSON.stringify(entry) === text);
		if (index >= 0) {
			return index;
		}
		this.#materials.push(description);
		return this.#materials.length - 1;
	}

	//==============================================================================
	// 장면 빛 읽기. (해, 채움 빛, 점광과 스포트라이트, 하늘과 땅 반구나 환경맵, 앞서 읽은 빛은 지운다)
	//==============================================================================
	/**
	 * @param { LightEnvironment } lightEnvironment - 장면 빛.
	 * @param { object } [options] - 빛의 크기. (sunAngularRadius 해의 반각 라디안, pointLightRadius 점광의 반지름, 기본 0 은 또렷한 그림자)
	 */
	setLightEnvironment(lightEnvironment, options = {}) {
		this.#lights = [];
		const addDirectional = (direction, color, bakeMode, angularRadius) => {
			if (bakeMode !== LightBakeMode.realtime && color.some((value) => value !== 0)) {
				this.#lights.push({ kind: "directional", direction: direction.slice(), color: color.slice(), bakeMode: bakeMode, angularRadius: angularRadius });
			}
		};
		addDirectional(lightEnvironment.getSunDirection(), lightEnvironment.getSunColor(), lightEnvironment.getSunBakeMode(), options.sunAngularRadius !== undefined ? options.sunAngularRadius : 0);
		addDirectional(lightEnvironment.getFillLight().direction, lightEnvironment.getFillLight().color, lightEnvironment.getFillBakeMode(), 0);
		for (const pointLight of lightEnvironment.getPointLights()) {
			if (pointLight.bakeMode === LightBakeMode.realtime) {
				continue;
			}
			this.#lights.push({
				kind: "point",
				position: pointLight.position.slice(),
				color: pointLight.color.map((value) => value * pointLight.intensity),
				range: pointLight.range,
				decay: pointLight.decay,
				rangeExponent: pointLight.rangeExponent,
				wrap: pointLight.wrap,
				...(pointLight.direction !== null ? { direction: pointLight.direction.slice(), innerConeAngle: pointLight.innerConeAngle, outerConeAngle: pointLight.outerConeAngle } : {}),
				radius: options.pointLightRadius !== undefined ? options.pointLightRadius : 0,
				bakeMode: pointLight.bakeMode,
			});
		}
		const environmentMap = lightEnvironment.getEnvironmentMap();
		if (environmentMap !== null && environmentMap.getSphericalHarmonics() !== null) {
			this.#environment = {
				coefficients: readJsonNumbers(environmentMap.getSphericalHarmonics().getCoefficients()),
				rotation: lightEnvironment.getEnvironmentRotation(),
				exposure: lightEnvironment.getEnvironmentExposure(),
			};
			return;
		}
		this.#environment = { skyColor: lightEnvironment.getSkyColor().slice(), groundColor: lightEnvironment.getGroundColor().slice() };
	}

	//==============================================================================
	// 하늘을 .hdr 파일로 정하기. (setLightEnvironment 뒤에 부른다)
	//==============================================================================
	/**
	 * @param { string } fileName - 등장방형 .hdr 파일. (자료 파일의 폴더에서의 자리)
	 * @param { number } [rotation] - 가로 돌림. (라디안, LightEnvironment.setEnvironmentRotation 과 같은 뜻, 기본 0)
	 * @param { number } [exposure] - 밝기 배. (기본 1)
	 */
	setEnvironmentFile(fileName, rotation = 0, exposure = 1) {
		this.#environment = { file: fileName, rotation: rotation, exposure: exposure };
	}

	//==============================================================================
	// 빛 꼴이 ÷π 인지 정하기. (ToonLightModel.isEnergyNormalized 와 같은 뜻, 하늘과 땅 반구와 해와 점광이 1 / π 로 든다)
	//==============================================================================
	/**
	 * @param { boolean } isEnergyNormalized - ÷π 면 true. (처음 false)
	 */
	setEnergyNormalized(isEnergyNormalized) {
		this.#isEnergyNormalized = isEnergyNormalized === true;
	}

	//==============================================================================
	// 굽기 설정. (주지 않은 것은 도구의 처음 값, 다시 부르면 앞에 준 것을 통째로 바꾼다)
	//==============================================================================
	/**
	 * @param { object } settings - { texelsPerUnit 월드 1 마다의 텍셀 수(16), maximumSize 아틀라스 한 변의 상한(1024), padding 조각 사이의 텍셀(4), sampleCount 텍셀마다의 표본(256), bounceCount 튕기는 수(4), seed 씨앗(1), isDenoised 잡음 거르기(참), isDirectional 방향 라이트맵(참), probeSampleCount 프로브마다의 표본(4096) }.
	 */
	setSettings(settings) {
		this.#settings = { ...settings };
	}

	//==============================================================================
	// 구울 라이트 프로브의 격자 정하기.
	//==============================================================================
	/**
	 * @param { object | null } lightProbes - { minimum, maximum, spacing, blockedThreshold }. (LightProbeGroup 의 생성과 같은 뜻, null 이면 굽지 않는다)
	 */
	setLightProbes(lightProbes) {
		if (lightProbes === null) {
			this.#lightProbes = null;
			return;
		}
		const spacing = typeof lightProbes.spacing === "number" ? [lightProbes.spacing, lightProbes.spacing, lightProbes.spacing] : Vector3.from(lightProbes.spacing).toArray();
		this.#lightProbes = { minimum: Vector3.from(lightProbes.minimum).toArray(), maximum: Vector3.from(lightProbes.maximum).toArray(), spacing: spacing, blockedThreshold: lightProbes.blockedThreshold !== undefined ? lightProbes.blockedThreshold : 0.25 };
	}

	//==============================================================================
	// 자료로 쓰기. (굽는 도구에 주는 글)
	//==============================================================================
	/**
	 * @returns { string } JSON 글.
	 */
	toJsonText() {
		return System.JSON.stringify({
			kind: LIGHT_BAKE_SCENE_KIND,
			version: LIGHT_BAKE_SCENE_VERSION,
			isEnergyNormalized: this.#isEnergyNormalized,
			settings: this.#settings,
			environment: this.#environment,
			lights: this.#lights,
			meshes: this.#meshes,
			materials: this.#materials,
			objects: this.#objects,
			...(this.#lightProbes !== null ? { lightProbes: this.#lightProbes } : {}),
		});
	}
}
