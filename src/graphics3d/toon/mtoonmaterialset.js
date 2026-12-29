//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";
import { decodeGlbImage, readGlbDrawableRanges, readGlbImages } from "./glbmeshreader.js";
import { applyMtoonAmbientLight, applyMtoonLightResponse, encodeMtoonColor, isColorGiven, isMtoonOutlined, MtoonOutlineWidthMode, multiplyMtoonPixels, packMtoonMaskPixels, readMtoonOutlineWidthPixels, resolveMtoonShade } from "./mtoonmaterial.js";
import { ToonMaterial } from "./toonmaterial.js";


//==============================================================================
// VRM 툰 재질(MToon)의 그리기 꼴 묶음. (재질 범위마다의 그리기 꼴과 그것이 쓰는 텍스처, 재질마다의 빛 묶음을 쥔다)
// - readGlbArrays 를 readOptions.isMtoonFollowed 로 읽은 재질 범위를 받는다. MToon 이 아닌 범위는 바탕 텍스처와 빛남 텍스처만 더한다.
// - 그리기 꼴은 범위의 drawOptions 를 베낀 평범한 객체다. 그대로 ToonRenderer.drawMesh 나 DrawQueue3D.addMesh 에 주고, 뼈대가 있으면 jointMatrices 를, 표정이 있으면 morphWeights 를 더해 쓴다.
// - 뼈대 모형(SkinnedModel)은 loadForSkinnedModel 로 지어 getDrawableOptionsList 를 DrawQueue3D.addSkinnedModel 이나 ToonRenderer.drawSkinnedModel 의 드로어블마다의 꼴로 준다.
// - 그늘 띠와 림과 바탕빛 고르기는 재질마다 달라 빛 묶음(ToonLightSet)을 재질마다 하나 둔다. 값은 렌더러의 기본 빛 묶음에서 베껴 온다.
//   기본 빛을 고치면 update 를 부른 뒤부터 따라간다. (판 번호가 같으면 베끼지 않는다) 그림자는 렌더러의 기본 빛 묶음 것을 받는다.
// - 텍스처 흐름(uvAnimationScroll)은 update 가 uvTransform 의 옮김으로, 돌림(uvAnimationRotation)과 마스크는 uvMotion 으로 건다.
//==============================================================================
/**
 * @example <caption>VRM 의 툰 재질로 그리기</caption>
 * import { ToonRenderer, DrawQueue3D, MtoonMaterialSet, readGlbArrays, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const arrayBuffer = await (await fetch("examples/ancientmountain/assets/mannequin_female.glb")).arrayBuffer();
 * const arrays = readGlbArrays(arrayBuffer, null, renderer.getColorSpace(), { isMtoonFollowed: true });
 * const mesh = renderer.createMesh(arrays);
 * const materialSet = await MtoonMaterialSet.load(renderer, arrayBuffer, arrays.materialRanges);
 * const camera = new Camera3D();
 * camera.setPerspective(0.8, 0.1, 100);
 * camera.lookAt(Vector3.create(0, 1.5, 4), Vector3.create(0, 1, 0), Vector3.create(0, 1, 0));
 * materialSet.update(1 / 60);
 * materialSet.updateScreenOutline(4, 0.8);
 * const queue = new DrawQueue3D();
 * for (const drawOptions of materialSet.getDrawOptionsList()) {
 * 	queue.addMesh(mesh, Matrix4.createIdentity(), drawOptions);
 * }
 * queue.draw(renderer, camera);
 * materialSet.destroy();
 * @example <caption>VRM 을 뼈대 모형으로 그리기</caption>
 * import { ToonRenderer, DrawQueue3D, MtoonMaterialSet, SkinnedModel, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
 * const renderer = new ToonRenderer(webGL2RenderingContext);
 * const arrayBuffer = await (await fetch("examples/ancientmountain/assets/mannequin_female.glb")).arrayBuffer();
 * const skinnedModel = await SkinnedModel.loadFromBytes(webGL2RenderingContext, arrayBuffer, null, renderer.getColorSpace(), { isMtoonFollowed: true });
 * const materialSet = await MtoonMaterialSet.loadForSkinnedModel(renderer, arrayBuffer);
 * const camera = new Camera3D();
 * camera.setPerspective(0.8, 0.1, 100);
 * camera.lookAt(Vector3.create(0, 1.5, 4), Vector3.create(0, 1, 0), Vector3.create(0, 1, 0));
 * skinnedModel.update(1 / 60);
 * materialSet.update(1 / 60);
 * const queue = new DrawQueue3D();
 * queue.addSkinnedModel(skinnedModel, Matrix4.createIdentity(), {}, materialSet.getDrawableOptionsList());
 * queue.draw(renderer, camera);
 * materialSet.destroy();
 * skinnedModel.destroy();
 */
export class MtoonMaterialSet extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { ToonRenderer } */ #renderer;
	/** @private @type { Array<object> } */ #drawOptionsList; // 재질 범위와 같은 차례의 그리기 꼴.
	/** @private @type { Array<object> } */ #scrolledList; // 흐르기만 하는 꼴. ({ drawOptions, speed })
	/** @private @type { Array<object> } */ #movedList; // 돌거나 움직임 마스크가 있는 꼴. ({ drawOptions, speed, rotationSpeed, isScrolledFirst, isMasked, scroll })
	/** @private @type { Array<object> } */ #screenOutlinedList; // 바깥선이 화면 비율인 꼴. ({ drawOptions, maximumDistance })
	/** @private @type { Map<number, object> } */ #lightTable; // 재질 차례마다의 빛 묶음. ({ lightSet, description })
	/** @private @type { Map<string, WebGLTexture | null> } */ #textureTable; // 지은 텍스처. (쓰임과 그림 차례로 지은 이름마다)
	/** @private @type { ToonMaterial | null } */ #toonMaterial; // 뼈대 모형의 드로어블을 툰으로 그리게 하는 재질. (loadForSkinnedModel 만, 없으면 null)
	/** @private @type { number } */ #environmentKey; // 마지막으로 베낀 장면 빛의 판 번호 합.
	/** @private @type { number } */ #responseVersion; // 마지막으로 베낀 빛 반응의 판 번호.

	//==============================================================================
	// 생성. (MtoonMaterialSet.load 로 짓는다)
	//==============================================================================
	/**
	 * @param { ToonRenderer } renderer - 텍스처를 올리고 기본 빛을 읽을 렌더러.
	 * @private
	 */
	constructor(renderer) {
		super();
		this.#renderer = renderer;
		this.#drawOptionsList = [];
		this.#scrolledList = [];
		this.#movedList = [];
		this.#screenOutlinedList = [];
		this.#lightTable = new System.Map();
		this.#textureTable = new System.Map();
		this.#toonMaterial = null;
		this.#environmentKey = -1;
		this.#responseVersion = -1;
	}

	//==============================================================================
	// 재질 범위의 텍스처와 빛 묶음을 지어 묶음 하나로. (쓰는 그림만 푼다)
	//==============================================================================
	/**
	 * @param { ToonRenderer } renderer - 그릴 렌더러.
	 * @param { ArrayBuffer } arrayBuffer - GLB 파일 전체. (재질 범위를 읽은 것)
	 * @param { Array<object> } materialRanges - readGlbArrays 나 readGlbNodeArrays 를 isMtoonFollowed 로 읽은 재질 범위.
	 * @returns { Promise<MtoonMaterialSet> } 지은 묶음. (다 쓰면 destroy)
	 */
	static async load(renderer, arrayBuffer, materialRanges) {
		const materialSet = new MtoonMaterialSet(renderer);
		const images = readGlbImages(arrayBuffer);
		const imageIndices = new System.Set();
		for (const materialRange of materialRanges) {
			for (const imageIndex of materialSet.readImageIndices(materialRange)) {
				imageIndices.add(imageIndex);
			}
		}
		const decodedImages = new System.Map();
		await System.Promise.all([...imageIndices].map(async (imageIndex) => {
			const image = images[imageIndex];
			if (image !== undefined && image.data.length > 0) {
				decodedImages.set(imageIndex, await decodeGlbImage(image));
			}
		}));
		for (const materialRange of materialRanges) {
			materialSet.addMaterialRange(materialRange, decodedImages);
		}
		materialSet.updateLights();
		return materialSet;
	}

	//==============================================================================
	// 뼈대 모형(SkinnedModel)의 드로어블마다의 묶음. (재질 범위를 따로 읽지 않아도 된다)
	// - 드로어블마다의 꼴은 getDrawableOptionsList 로 받는다. 드로어블은 저마다 제 모형이라 번호 범위가 없고, 바탕색은 tintColor 에, 툰으로 그리게 하는 ToonMaterial 은 material 에 담아 둔다.
	// - 바깥선은 모형도 isMtoonFollowed 로 읽어야 나온다. (켜지 않고 읽은 모형에는 껍데기가 없어 몸만 그린다)
	//==============================================================================
	/**
	 * @param { ToonRenderer } renderer - 그릴 렌더러.
	 * @param { ArrayBuffer } arrayBuffer - GLB 파일 전체. (모형을 SkinnedModel.loadFromBytes 로 읽은 것)
	 * @returns { Promise<MtoonMaterialSet> } 지은 묶음. (다 쓰면 destroy)
	 */
	static async loadForSkinnedModel(renderer, arrayBuffer) {
		const materialSet = await MtoonMaterialSet.load(renderer, arrayBuffer, readGlbDrawableRanges(arrayBuffer, renderer.getColorSpace()));
		materialSet.#toonMaterial = new ToonMaterial({ name: "mtoon" });
		for (const drawOptions of materialSet.#drawOptionsList) {
			delete drawOptions.indexStart;
			delete drawOptions.indexCount;
			drawOptions.material = materialSet.#toonMaterial;
		}
		return materialSet;
	}

	//==============================================================================
	// 재질 범위가 쓰는 그림 차례들.
	//==============================================================================
	/**
	 * @param { object } materialRange - 재질 범위.
	 * @returns { Array<number> } images 의 차례.
	 * @private
	 */
	readImageIndices(materialRange) {
		const mtoon = materialRange.mtoon !== undefined ? materialRange.mtoon : null;
		if (mtoon === null) {
			return [materialRange.baseColorImage, materialRange.emissiveImage].filter((imageIndex) => {
				return imageIndex >= 0;
			});
		}
		const textures = [mtoon.baseColorTexture, mtoon.shadeMultiplyTexture, mtoon.emissiveTexture, mtoon.normalTexture, mtoon.shadingShiftTexture, mtoon.rimMultiplyTexture, mtoon.matcapTexture, mtoon.outlineWidthMultiplyTexture, mtoon.uvAnimationMaskTexture];
		return textures.filter((texture) => {
			return texture !== null;
		}).map((texture) => {
			return texture.imageIndex;
		});
	}

	//==============================================================================
	// 재질 범위 하나의 그리기 꼴 짓기.
	//==============================================================================
	/**
	 * @param { object } materialRange - 재질 범위.
	 * @param { Map<number, object> } decodedImages - 그림 차례마다의 풀어 낸 그림.
	 * @private
	 */
	addMaterialRange(materialRange, decodedImages) {
		const drawOptions = System.Object.assign({ indexStart: materialRange.indexStart, indexCount: materialRange.indexCount }, materialRange.drawOptions);
		this.#drawOptionsList.push(drawOptions);
		const mtoon = materialRange.mtoon !== undefined ? materialRange.mtoon : null;
		if (mtoon === null) {
			this.addPlainTextures(drawOptions, materialRange, decodedImages);
			return;
		}
		this.addMtoonTextures(drawOptions, mtoon, decodedImages);
		if (!this.#lightTable.has(materialRange.materialIndex)) {
			const lightSet = this.#renderer.createLightSet();
			applyMtoonLightResponse(lightSet.getLightResponse(), mtoon);
			this.#lightTable.set(materialRange.materialIndex, { lightSet: lightSet, description: mtoon });
		}
		drawOptions.lightSet = this.#lightTable.get(materialRange.materialIndex).lightSet;
		if (mtoon.uvMotion !== null) {
			drawOptions.uvTransform = [0, 0, 1, 1];
			drawOptions.uvMotion = { rotation: 0, pivot: mtoon.uvMotion.pivot, axes: mtoon.uvMotion.axes, maskTexture: this.readUvMotionMaskTexture(mtoon, decodedImages) };
			this.#movedList.push({ drawOptions: drawOptions, speed: mtoon.uvScrollSpeed, rotationSpeed: mtoon.uvAnimationRotationSpeedFactor, isScrolledFirst: mtoon.uvMotion.isScrolledFirst, isMasked: drawOptions.uvMotion.maskTexture !== null, scroll: [0, 0] });
		}
		else if (mtoon.uvScrollSpeed[0] !== 0 || mtoon.uvScrollSpeed[1] !== 0) {
			drawOptions.uvTransform = [0, 0, 1, 1];
			this.#scrolledList.push({ drawOptions: drawOptions, speed: mtoon.uvScrollSpeed });
		}
		if (isMtoonOutlined(mtoon) && mtoon.outlineWidthMode === MtoonOutlineWidthMode.screenCoordinates) {
			drawOptions.outlineWidthScale = 1;
			const maximumDistance = mtoon.outlineScaledMaxDistance !== null ? mtoon.outlineScaledMaxDistance : System.Infinity;
			this.#screenOutlinedList.push({ drawOptions: drawOptions, maximumDistance: maximumDistance });
		}
	}

	//==============================================================================
	// MToon 이 아닌 재질의 텍스처. (바탕색과 빛남)
	//==============================================================================
	/**
	 * @param { object } drawOptions - 고칠 그리기 꼴.
	 * @param { object } materialRange - 재질 범위.
	 * @param { Map<number, object> } decodedImages - 풀어 낸 그림.
	 * @private
	 */
	addPlainTextures(drawOptions, materialRange, decodedImages) {
		const createReference = (imageIndex) => {
			return imageIndex >= 0 ? { imageIndex: imageIndex, isRepeated: true, isFiltered: true } : null;
		};
		const baseColorTexture = this.readImageTexture(createReference(materialRange.baseColorImage), decodedImages, true);
		if (baseColorTexture !== null) {
			drawOptions.baseColorTexture = baseColorTexture;
		}
		const emissiveTexture = this.readImageTexture(createReference(materialRange.emissiveImage), decodedImages, true);
		if (emissiveTexture !== null) {
			drawOptions.emissiveTexture = emissiveTexture;
		}
		// 드로어블(번호 범위가 없는 것)은 꼭짓점에 구운 빛남이 없어 그림이 없어도 색을 건다.
		if (emissiveTexture !== null || (materialRange.indexCount === 0 && isColorGiven(materialRange.emissiveFactor))) {
			drawOptions.emissiveColor = encodeMtoonColor(materialRange.emissiveFactor, this.#renderer.getColorSpace());
		}
	}

	//==============================================================================
	// MToon 의 텍스처. (그늘 색과 매트캡은 색을 곱해 굽고, 림 곱과 그늘 자리는 마스크 한 장으로, 굵기는 R 로 옮긴다)
	//==============================================================================
	/**
	 * @param { object } drawOptions - 고칠 그리기 꼴.
	 * @param { object } mtoon - 재질 범위의 MToon 서술.
	 * @param { Map<number, object> } decodedImages - 풀어 낸 그림.
	 * @private
	 */
	addMtoonTextures(drawOptions, mtoon, decodedImages) {
		const textureTable = {
			baseColorTexture: this.readImageTexture(mtoon.baseColorTexture, decodedImages, true),
			shadeColorTexture: this.readShadeTexture(mtoon, decodedImages),
			normalTexture: this.readImageTexture(mtoon.normalTexture, decodedImages, false),
			matcapTexture: this.readFactoredTexture(mtoon.matcapTexture, mtoon.matcapFactor, decodedImages, true),
			maskTexture: this.readMaskTexture(mtoon, decodedImages),
			outlineWidthTexture: this.readOutlineWidthTexture(mtoon, decodedImages),
		};
		// 빛남 색이 검으면 그림이 있어도 빛나지 않는다. (그리기 꼴은 빛남 그림만 있으면 흰색을 곱한다)
		if (drawOptions.emissiveColor !== undefined) {
			textureTable.emissiveTexture = this.readImageTexture(mtoon.emissiveTexture, decodedImages, true);
		}
		for (const [name, texture] of System.Object.entries(textureTable)) {
			if (texture !== null) {
				drawOptions[name] = texture;
			}
		}
	}

	//==============================================================================
	// 이름으로 텍스처 찾기. (없으면 지어 담는다, 같은 그림을 여러 재질이 같이 쓴다)
	//==============================================================================
	/**
	 * @param { string } key - 텍스처 이름.
	 * @param { Function } createEvent - 없을 때 부를 짓기. (텍스처나 null 을 돌려준다)
	 * @returns { WebGLTexture | null } 텍스처.
	 * @private
	 */
	readCachedTexture(key, createEvent) {
		if (!this.#textureTable.has(key)) {
			this.#textureTable.set(key, createEvent());
		}
		return this.#textureTable.get(key);
	}

	//==============================================================================
	// 그림 그대로의 텍스처.
	//==============================================================================
	/**
	 * @param { object | null } reference - { imageIndex, isRepeated, isFiltered }.
	 * @param { Map<number, object> } decodedImages - 풀어 낸 그림.
	 * @param { boolean } isColorData - 색이면 true, 노멀 같은 자료면 false.
	 * @returns { WebGLTexture | null } 텍스처. (그림이 없으면 null)
	 * @private
	 */
	readImageTexture(reference, decodedImages, isColorData) {
		if (reference === null || !decodedImages.has(reference.imageIndex)) {
			return null;
		}
		const key = `image ${reference.imageIndex} ${reference.isRepeated} ${reference.isFiltered} ${isColorData}`;
		return this.readCachedTexture(key, () => {
			return this.#renderer.createTexture(decodedImages.get(reference.imageIndex), { isRepeated: reference.isRepeated, isFiltered: reference.isFiltered, isColorData: isColorData });
		});
	}

	//==============================================================================
	// 그림에 선형 색을 곱해 구운 텍스처. (흰색이면 그림 그대로)
	//==============================================================================
	/**
	 * @param { object | null } reference - { imageIndex, isRepeated, isFiltered }.
	 * @param { Array<number> } factor - 곱할 선형 색.
	 * @param { Map<number, object> } decodedImages - 풀어 낸 그림.
	 * @param { boolean } isClamped - 가장자리를 붙일지. (매트캡은 되풀이하지 않는다)
	 * @returns { WebGLTexture | null } 텍스처.
	 * @private
	 */
	readFactoredTexture(reference, factor, decodedImages, isClamped) {
		if (reference === null || !decodedImages.has(reference.imageIndex)) {
			return null;
		}
		const isRepeated = reference.isRepeated && !isClamped;
		if (factor[0] === 1 && factor[1] === 1 && factor[2] === 1) {
			return this.readImageTexture({ imageIndex: reference.imageIndex, isRepeated: isRepeated, isFiltered: reference.isFiltered }, decodedImages, true);
		}
		const key = `factor ${reference.imageIndex} ${isRepeated} ${reference.isFiltered} ${factor.join(" ")}`;
		return this.readCachedTexture(key, () => {
			const pixels = this.readImagePixels(decodedImages.get(reference.imageIndex));
			const factoredPixels = multiplyMtoonPixels(pixels, factor, this.#renderer.getColorSpace());
			return this.#renderer.createTexture(factoredPixels, { isRepeated: isRepeated, isFiltered: reference.isFiltered });
		});
	}

	//==============================================================================
	// 그늘 색 텍스처. (램프의 바닥 칸으로 낼 수 있으면 null, 그늘 그림이 없으면 그늘 색 한 화소)
	//==============================================================================
	/**
	 * @param { object } mtoon - MToon 서술.
	 * @param { Map<number, object> } decodedImages - 풀어 낸 그림.
	 * @returns { WebGLTexture | null } 텍스처.
	 * @private
	 */
	readShadeTexture(mtoon, decodedImages) {
		const shade = resolveMtoonShade(mtoon);
		if (!shade.isTextureUsed) {
			return null;
		}
		const shadeTexture = this.readFactoredTexture(mtoon.shadeMultiplyTexture, shade.textureFactor, decodedImages, false);
		if (shadeTexture !== null) {
			return shadeTexture;
		}
		return this.readCachedTexture(`color ${shade.textureFactor.join(" ")}`, () => {
			const whitePixels = { width: 1, height: 1, data: new System.Uint8Array([255, 255, 255, 255]) };
			const colorPixels = multiplyMtoonPixels(whitePixels, shade.textureFactor, this.#renderer.getColorSpace());
			return this.#renderer.createTexture(colorPixels, { isMipmapped: false });
		});
	}

	//==============================================================================
	// 림 곱과 그늘 자리를 담은 마스크 텍스처. (둘 다 없으면 null, 림도 매트캡도 없는 재질의 림 곱은 넣지 않는다)
	//==============================================================================
	/**
	 * @param { object } mtoon - MToon 서술.
	 * @param { Map<number, object> } decodedImages - 풀어 낸 그림.
	 * @returns { WebGLTexture | null } 텍스처.
	 * @private
	 */
	readMaskTexture(mtoon, decodedImages) {
		const isMatcapMultiplied = mtoon.isMatcapRimMultiplied;
		const isRimUsed = (mtoon.matcapTexture !== null && isMatcapMultiplied) || mtoon.parametricRimColorFactor.some((value) => {
			return value > 0;
		});
		const readGivenReference = (reference) => {
			return reference !== null && decodedImages.has(reference.imageIndex) ? reference : null;
		};
		const rimReference = isRimUsed ? readGivenReference(mtoon.rimMultiplyTexture) : null;
		const shiftReference = readGivenReference(mtoon.shadingShiftTexture);
		const samplerReference = shiftReference !== null ? shiftReference : rimReference;
		if (samplerReference === null) {
			return null;
		}
		const isShiftNegative = mtoon.shadingShiftTextureScale < 0;
		const key = `mask ${rimReference !== null ? rimReference.imageIndex : -1} ${shiftReference !== null ? shiftReference.imageIndex : -1} ${isShiftNegative} ${isMatcapMultiplied} ${samplerReference.isRepeated} ${samplerReference.isFiltered}`;
		return this.readCachedTexture(key, () => {
			const rimPixels = rimReference !== null ? this.readImagePixels(decodedImages.get(rimReference.imageIndex)) : null;
			const shiftPixels = shiftReference !== null ? this.readImagePixels(decodedImages.get(shiftReference.imageIndex)) : null;
			const maskPixels = packMtoonMaskPixels(rimPixels, shiftPixels, mtoon.shadingShiftTextureScale, this.#renderer.getColorSpace(), isMatcapMultiplied);
			return this.#renderer.createTexture(maskPixels, { isRepeated: samplerReference.isRepeated, isFiltered: samplerReference.isFiltered, isColorData: false });
		});
	}

	//==============================================================================
	// 바깥선 굵기 텍스처. (바깥선이 없는 재질은 null)
	//==============================================================================
	/**
	 * @param { object } mtoon - MToon 서술.
	 * @param { Map<number, object> } decodedImages - 풀어 낸 그림.
	 * @returns { WebGLTexture | null } 텍스처.
	 * @private
	 */
	readOutlineWidthTexture(mtoon, decodedImages) {
		const reference = mtoon.outlineWidthMultiplyTexture;
		if (reference === null || !decodedImages.has(reference.imageIndex) || !isMtoonOutlined(mtoon)) {
			return null;
		}
		return this.readCachedTexture(`outline ${reference.imageIndex} ${mtoon.outlineWidthChannel} ${reference.isRepeated} ${reference.isFiltered}`, () => {
			const widthPixels = readMtoonOutlineWidthPixels(this.readImagePixels(decodedImages.get(reference.imageIndex)), mtoon.outlineWidthChannel);
			return this.#renderer.createTexture(widthPixels, { isRepeated: reference.isRepeated, isFiltered: reference.isFiltered, isColorData: false });
		});
	}

	//==============================================================================
	// 움직임 마스크 텍스처. (움직이지 않거나 마스크가 없는 재질은 null)
	//==============================================================================
	/**
	 * @param { object } mtoon - MToon 서술.
	 * @param { Map<number, object> } decodedImages - 풀어 낸 그림.
	 * @returns { WebGLTexture | null } 텍스처.
	 * @private
	 */
	readUvMotionMaskTexture(mtoon, decodedImages) {
		const reference = mtoon.uvAnimationMaskTexture;
		if (reference === null || !decodedImages.has(reference.imageIndex)) {
			return null;
		}
		return this.readCachedTexture(`motion ${reference.imageIndex} ${mtoon.uvAnimationMaskChannel} ${reference.isRepeated} ${reference.isFiltered}`, () => {
			const maskPixels = readMtoonOutlineWidthPixels(this.readImagePixels(decodedImages.get(reference.imageIndex)), mtoon.uvAnimationMaskChannel);
			return this.#renderer.createTexture(maskPixels, { isRepeated: reference.isRepeated, isFiltered: reference.isFiltered, isColorData: false });
		});
	}

	//==============================================================================
	// 풀어 낸 그림의 화소. (텍스처로 올려 프레임버퍼로 읽는다, 2D 캔버스는 알파를 곱했다 나눠 비치는 화소의 색을 잃는다)
	//==============================================================================
	/**
	 * @param { object } image - decodeGlbImage 의 그림.
	 * @returns { object } { width, height, data: Uint8Array RGBA }.
	 * @private
	 */
	readImagePixels(image) {
		const webGL2RenderingContext = this.#renderer.getWebGL2RenderingContext();
		const texture = this.#renderer.createTexture(image, { isMipmapped: false, isColorData: false });
		const data = new System.Uint8Array(image.width * image.height * 4);
		const previousFramebuffer = webGL2RenderingContext.getParameter(webGL2RenderingContext.READ_FRAMEBUFFER_BINDING);
		const framebuffer = webGL2RenderingContext.createFramebuffer();
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.READ_FRAMEBUFFER, framebuffer);
		webGL2RenderingContext.framebufferTexture2D(webGL2RenderingContext.READ_FRAMEBUFFER, webGL2RenderingContext.COLOR_ATTACHMENT0, webGL2RenderingContext.TEXTURE_2D, texture, 0);
		webGL2RenderingContext.readPixels(0, 0, image.width, image.height, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, data);
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.READ_FRAMEBUFFER, previousFramebuffer);
		webGL2RenderingContext.deleteFramebuffer(framebuffer);
		this.#renderer.deleteTexture(texture);
		return { width: image.width, height: image.height, data: data };
	}

	//==============================================================================
	// 그리기 꼴 목록 반환. (load 에 준 재질 범위와 같은 차례, 객체는 늘 같은 것이라 뼈대 행렬 같은 칸을 더해 두고 쓴다)
	//==============================================================================
	/**
	 * @returns { Array<object> } 그리기 꼴.
	 */
	getDrawOptionsList() {
		return this.#drawOptionsList;
	}

	//==============================================================================
	// 뼈대 모형의 드로어블마다의 꼴 반환. (loadForSkinnedModel 로 지은 묶음의 것, options 는 getDrawOptionsList 와 같은 객체라 update 와 updateScreenOutline 이 그대로 걸린다)
	//==============================================================================
	/**
	 * @returns { Array<{ drawable: number, options: object }> } DrawQueue3D.addSkinnedModel 과 ToonRenderer.drawSkinnedModel 의 drawableOptionsList. (부를 때마다 새 배열)
	 */
	getDrawableOptionsList() {
		return this.#drawOptionsList.map((drawOptions, drawableIndex) => {
			return { drawable: drawableIndex, options: drawOptions };
		});
	}

	//==============================================================================
	// 갱신. (흐르고 도는 텍스처를 움직이고 렌더러의 기본 빛을 따라간다, 기본 빛을 고친 뒤 그리기 전에 프레임마다 한 번)
	//==============================================================================
	/**
	 * @param { number } deltaTime - 앞 갱신에서 지난 시간. (초)
	 */
	update(deltaTime) {
		for (const { drawOptions, speed } of this.#scrolledList) {
			// 되풀이 하나 안에 두어 오래 돌려도 자리의 정밀도를 잃지 않는다.
			drawOptions.uvTransform[0] = (drawOptions.uvTransform[0] + speed[0] * deltaTime) % 1;
			drawOptions.uvTransform[1] = (drawOptions.uvTransform[1] + speed[1] * deltaTime) % 1;
		}
		for (const motion of this.#movedList) {
			this.updateUvMotion(motion, deltaTime);
		}
		this.updateLights();
	}

	//==============================================================================
	// 돌거나 움직임 마스크가 있는 꼴 하나 움직이기.
	// - 마스크가 없으면 각은 한 바퀴, 돌림 다음에 걸리는 흐름은 되풀이 하나 안에 둔다. 마스크를 곱하는 값은 접으면 0 과 1 사이인 곳이 튀어 접지 않는다.
	// - 흐른 다음 도는 것(0.x)은 돌린 흐름을 옮김으로 준다. (마스크가 있으면 돌림 다음에 흐르는 차례다)
	//==============================================================================
	/**
	 * @param { object } motion - #movedList 의 원소.
	 * @param { number } deltaTime - 지난 시간. (초)
	 * @private
	 */
	updateUvMotion(motion, deltaTime) {
		const { drawOptions, speed, scroll } = motion;
		const isRotatedFirst = motion.isMasked || !motion.isScrolledFirst;
		const rotation = drawOptions.uvMotion.rotation + motion.rotationSpeed * deltaTime;
		drawOptions.uvMotion.rotation = motion.isMasked ? rotation : rotation % (System.Math.PI * 2);
		for (let axis = 0; axis < 2; ++axis) {
			const value = scroll[axis] + speed[axis] * deltaTime;
			scroll[axis] = motion.isMasked || !isRotatedFirst ? value : value % 1;
		}
		const cosine = isRotatedFirst ? 1 : System.Math.cos(drawOptions.uvMotion.rotation);
		const sine = isRotatedFirst ? 0 : System.Math.sin(drawOptions.uvMotion.rotation);
		drawOptions.uvTransform[0] = cosine * scroll[0] + sine * scroll[1];
		drawOptions.uvTransform[1] = cosine * scroll[1] - sine * scroll[0];
	}

	//==============================================================================
	// 재질마다의 빛 묶음을 렌더러의 기본 빛에 맞추기. (판 번호가 바뀌었을 때만)
	//==============================================================================
	/**
	 * @private
	 */
	updateLights() {
		const sceneLightSet = this.#renderer.getLightSet();
		const sceneEnvironment = sceneLightSet.getLightEnvironment();
		const sceneResponse = sceneLightSet.getLightResponse();
		const environmentKey = sceneEnvironment.getVersion() + sceneEnvironment.getEnvironmentVersion();
		const responseVersion = sceneResponse.getVersion();
		if (environmentKey !== this.#environmentKey) {
			for (const { lightSet, description } of this.#lightTable.values()) {
				const lightEnvironment = lightSet.getLightEnvironment();
				lightEnvironment.copyFrom(sceneEnvironment);
				applyMtoonAmbientLight(lightEnvironment, description);
			}
			this.#environmentKey = environmentKey;
		}
		if (responseVersion !== this.#responseVersion) {
			for (const { lightSet } of this.#lightTable.values()) {
				const lightResponse = lightSet.getLightResponse();
				lightResponse.setLightModel(sceneResponse.getLightModel());
				lightResponse.setLightIntensityLimited(sceneResponse.isLightIntensityLimited());
				lightResponse.setEnvironmentDiffuse(sceneResponse.isEnvironmentDiffuse());
				lightResponse.setLightProbeDiffuse(sceneResponse.isLightProbeDiffuse());
				lightResponse.setLightmapDiffuse(sceneResponse.isLightmapDiffuse());
			}
			this.#responseVersion = responseVersion;
		}
	}

	//==============================================================================
	// 화면 비율 바깥선의 굵기 맞추기. (outlineWidthMode 가 screenCoordinates 인 재질만, 모형 하나에 거리 하나)
	// - 껍데기는 비율을 그대로 길이로 지었다. 그 거리에서 화면 높이에 드는 길이를 배로 준다. 모형 안의 앞뒤는 거리가 달라도 같은 굵기다.
	// - VRM 0.x 의 재질은 _OutlineScaledMaxDistance 보다 멀면 그 거리의 길이로 멈춰 멀수록 가늘어진다.
	//==============================================================================
	/**
	 * @param { number } distance - 카메라에서 모형까지의 거리. (모형을 키워 그리면 그 배로 나눈 값)
	 * @param { number } fieldOfView - 세로 시야각. (라디안)
	 */
	updateScreenOutline(distance, fieldOfView) {
		for (const { drawOptions, maximumDistance } of this.#screenOutlinedList) {
			drawOptions.outlineWidthScale = 2 * System.Math.min(distance, maximumDistance) * System.Math.tan(fieldOfView / 2);
		}
	}

	//==============================================================================
	// 지은 텍스처와 이 묶음의 재질로 지은 프로그램 지우기. (그리기 꼴은 더 쓰지 않는다)
	//==============================================================================
	destroy() {
		for (const texture of this.#textureTable.values()) {
			this.#renderer.deleteTexture(texture);
		}
		this.#textureTable.clear();
		if (this.#toonMaterial !== null) {
			this.#renderer.deleteMaterial(this.#toonMaterial); // 프로그램은 재질마다 따로다.
			this.#toonMaterial = null;
		}
		this.#lightTable.clear();
		this.#drawOptionsList = [];
		this.#scrolledList = [];
		this.#movedList = [];
		this.#screenOutlinedList = [];
	}
}
