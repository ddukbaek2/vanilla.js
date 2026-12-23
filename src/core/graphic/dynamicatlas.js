//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";


//==============================================================================
// 상수 목록.
//==============================================================================
const SHELF_HEIGHT_STEP = 8; // 선반 높이를 맞추는 눈금. (높이가 조금 다른 그림이 같은 선반을 다시 쓰게)
const SHELF_WASTE_RATIO = 1.5; // 선반 높이가 그림 높이의 이 배를 넘으면 먼저 고르지 않는다.
const MINIMUM_PADDING = 2; // 그림 둘레에 늘려 붙이는 가장자리의 가장 얇은 두께. (화소)
const MAXIMUM_PADDING = 8; // 가장 두꺼운 두께.
const PADDING_SIZE_RATIO = 32; // 그림의 긴 쪽 이만큼마다 가장자리 한 화소.
const OUTSIDE_SAMPLE_DISTANCE = 0.71; // 멀티샘플 화면의 가장자리 화소가 그림 밖을 읽는 가장 먼 거리. (화면 화소, 화소 가운데에서 모서리까지)
const MAXIMUM_PAGE_COUNT = 4; // 장 수 한도.
const UNUSED_FRAME_COUNT = 60; // 이 프레임 수 동안 그리지 않은 그림은 자리가 모자랄 때 놓는다.
const MINIMUM_PAGE_SIZE = 64; // 한 장의 가장 작은 크기.

// 그림을 가장자리까지 늘려 옮기는 셰이더. (정점 버퍼 없이 뷰포트를 덮는 세모 하나, 화소 값을 그대로 옮긴다)
const COPY_VERTEX_SHADER_SOURCE = `#version 300 es
void main() {
	vec2 position = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
	gl_Position = vec4(position * 2.0 - 1.0, 0.0, 1.0);
}
`;
const COPY_FRAGMENT_SHADER_SOURCE = `#version 300 es
precision highp float;
uniform highp sampler2D sourceImage;
uniform highp ivec4 sourceRect; // 옮길 자리의 왼쪽과 위, 그림의 마지막 칸 번호.
out vec4 fragmentColor;
void main() {
	ivec2 texel = clamp(ivec2(gl_FragCoord.xy) - sourceRect.xy, ivec2(0), sourceRect.zw);
	fragmentColor = texelFetch(sourceImage, texel, 0);
}
`;
// 옮기는 동안 끄는 GL 기능. (끝나면 앞 상태로 되돌린다)
const COPY_DISABLED_CAPABILITY_NAME_LIST = ["BLEND", "SCISSOR_TEST", "DEPTH_TEST", "STENCIL_TEST", "CULL_FACE", "DITHER", "RASTERIZER_DISCARD", "SAMPLE_ALPHA_TO_COVERAGE", "SAMPLE_COVERAGE", "POLYGON_OFFSET_FILL"];


//==============================================================================
// 그림 둘레에 늘려 붙이는 가장자리 두께. (큰 그림일수록 크게 줄여 그리므로 두껍게)
//==============================================================================
/**
 * @param { number } width 그림의 너비. (화소)
 * @param { number } height 그림의 높이. (화소)
 * @returns { number } 두께. (화소)
 */
export function readAtlasPadding(width, height) {
	const padding = System.Math.ceil(System.Math.max(width, height) / PADDING_SIZE_RATIO);
	return System.Math.max(MINIMUM_PADDING, System.Math.min(padding, MAXIMUM_PADDING));
}

//==============================================================================
// 그 두께로 옆 그림이 새지 않는 가장 작은 배율. (이보다 줄여 그리면 멀티샘플 화면의 가장자리 화소가 둘레 밖을 읽는다)
//==============================================================================
/**
 * @param { number } padding 가장자리 두께. (화소)
 * @returns { number } 배율. (그림 화소 하나가 화면에서 차지하는 화소 수)
 */
export function readAtlasMinimumScale(padding) {
	return OUTSIDE_SAMPLE_DISTANCE / (padding - 0.5);
}


//==============================================================================
// 선반 배치. (한 장 안에서 사각형 자리를 나눠 주고 돌려받는다, 러스트 판과 같은 차례로 같은 자리를 준다)
// - 높이를 눈금에 맞춘 선반을 위에서부터 쌓고, 선반마다 빈 칸 목록을 왼쪽부터 둔다.
// - 고르는 차례: 높이가 맞는 쓰는 선반(가장 낮은 것), 빈 선반(남는 높이는 떼어 새 빈 선반으로), 새 선반, 높이가 되는 아무 선반.
// - 돌려받으면 이웃 빈 칸과 합치고, 다 빈 선반은 이웃 빈 선반과 합치고, 맨 아래면 걷는다.
//==============================================================================
export class AtlasShelfPacker extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { number } */ #width;
	/** @private @type { number } */ #height;
	/** @private @type { number } */ #usedHeight; // 선반이 쌓인 높이.
	/** @private @type { Array<{ y: number, height: number, itemCount: number, spanList: Array<{ x: number, width: number }> }> } */ #shelfList; // 위에서부터.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { number } width 장의 너비. (화소)
	 * @param { number } height 장의 높이. (화소)
	 */
	constructor(width, height) {
		super();
		this.#width = width;
		this.#height = height;
		this.#usedHeight = 0;
		this.#shelfList = [];
	}

	//==============================================================================
	// 자리 하나 받기.
	//==============================================================================
	/**
	 * @param { number } width 너비. (화소)
	 * @param { number } height 높이. (화소)
	 * @returns { { x: number, y: number } | null } 왼쪽 위. (자리가 없으면 null)
	 */
	allocate(width, height) {
		if (width <= 0 || height <= 0 || width > this.#width || height > this.#height) {
			return null;
		}
		let shelf = this.findShelf(width, height, true, SHELF_WASTE_RATIO);
		if (shelf === null) {
			shelf = this.splitEmptyShelf(height);
		}
		if (shelf === null) {
			shelf = this.pushShelf(height);
		}
		if (shelf === null) {
			shelf = this.findShelf(width, height, false, System.Infinity);
		}
		if (shelf === null) {
			return null;
		}
		const spanIndex = shelf.spanList.findIndex((span) => span.width >= width);
		const span = shelf.spanList[spanIndex];
		const position = { x: span.x, y: shelf.y };
		span.x += width;
		span.width -= width;
		if (span.width === 0) {
			shelf.spanList.splice(spanIndex, 1);
		}
		shelf.itemCount += 1;
		return position;
	}

	//==============================================================================
	// 자리 돌려주기. (받을 때의 왼쪽 위와 너비)
	//==============================================================================
	/**
	 * @param { number } x 받은 왼쪽.
	 * @param { number } y 받은 위.
	 * @param { number } width 받을 때의 너비.
	 */
	release(x, y, width) {
		const shelfIndex = this.#shelfList.findIndex((shelf) => shelf.y === y);
		const shelf = this.#shelfList[shelfIndex];
		const spanList = shelf.spanList;
		let spanIndex = spanList.findIndex((span) => span.x > x);
		if (spanIndex < 0) {
			spanIndex = spanList.length;
		}
		spanList.splice(spanIndex, 0, { x: x, width: width });
		// 오른쪽, 왼쪽 이웃과 잇는다.
		for (const leftIndex of [spanIndex, spanIndex - 1]) {
			const leftSpan = spanList[leftIndex];
			const rightSpan = spanList[leftIndex + 1];
			if (leftSpan !== undefined && rightSpan !== undefined && leftSpan.x + leftSpan.width === rightSpan.x) {
				leftSpan.width += rightSpan.width;
				spanList.splice(leftIndex + 1, 1);
			}
		}
		shelf.itemCount -= 1;
		if (shelf.itemCount === 0) {
			this.mergeEmptyShelf(shelfIndex);
		}
	}

	//==============================================================================
	// 아무것도 들지 않았는지.
	//==============================================================================
	/**
	 * @returns { boolean } 비었으면 참.
	 */
	isEmpty() {
		return this.#shelfList.length === 0;
	}

	//==============================================================================
	// 자리가 있는 가장 낮은 선반 찾기. (높이가 같으면 위의 것)
	//==============================================================================
	/**
	 * @private
	 * @param { number } width 너비.
	 * @param { number } height 높이.
	 * @param { boolean } isUsedOnly 무언가 든 선반만 볼지.
	 * @param { number } wasteRatio 그림 높이의 이 배보다 높은 선반은 보지 않는다.
	 * @returns { object | null } 선반.
	 */
	findShelf(width, height, isUsedOnly, wasteRatio) {
		let bestShelf = null;
		const heightLimit = System.Math.max(height * wasteRatio, height + SHELF_HEIGHT_STEP);
		for (const shelf of this.#shelfList) {
			if (shelf.height < height || shelf.height > heightLimit || (isUsedOnly && shelf.itemCount === 0)) {
				continue;
			}
			if (bestShelf !== null && bestShelf.height <= shelf.height) {
				continue;
			}
			if (shelf.spanList.some((span) => span.width >= width)) {
				bestShelf = shelf;
			}
		}
		return bestShelf;
	}

	//==============================================================================
	// 빈 선반을 그 높이로 줄여 쓰기. (남는 높이는 떼어 아래의 새 빈 선반으로 둔다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } height 높이.
	 * @returns { object | null } 선반. (맞는 빈 선반이 없으면 null)
	 */
	splitEmptyShelf(height) {
		let bestIndex = -1;
		for (let shelfIndex = 0; shelfIndex < this.#shelfList.length; ++shelfIndex) {
			const shelf = this.#shelfList[shelfIndex];
			if (shelf.itemCount === 0 && shelf.height >= height && (bestIndex < 0 || shelf.height < this.#shelfList[bestIndex].height)) {
				bestIndex = shelfIndex;
			}
		}
		if (bestIndex < 0) {
			return null;
		}
		const shelf = this.#shelfList[bestIndex];
		const shelfHeight = System.Math.min(alignShelfHeight(height), shelf.height);
		if (shelfHeight < shelf.height) {
			this.#shelfList.splice(bestIndex + 1, 0, { y: shelf.y + shelfHeight, height: shelf.height - shelfHeight, itemCount: 0, spanList: [{ x: 0, width: this.#width }] });
			shelf.height = shelfHeight;
		}
		return shelf;
	}

	//==============================================================================
	// 맨 아래에 새 선반 쌓기.
	//==============================================================================
	/**
	 * @private
	 * @param { number } height 높이.
	 * @returns { object | null } 선반. (높이가 모자라면 null)
	 */
	pushShelf(height) {
		const remainingHeight = this.#height - this.#usedHeight;
		if (height > remainingHeight) {
			return null;
		}
		const shelf = { y: this.#usedHeight, height: System.Math.min(alignShelfHeight(height), remainingHeight), itemCount: 0, spanList: [{ x: 0, width: this.#width }] };
		this.#shelfList.push(shelf);
		this.#usedHeight += shelf.height;
		return shelf;
	}

	//==============================================================================
	// 다 빈 선반을 이웃 빈 선반과 잇기. (맨 아래면 걷는다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } shelfIndex 다 빈 선반의 번호.
	 */
	mergeEmptyShelf(shelfIndex) {
		const shelfList = this.#shelfList;
		for (const upperIndex of [shelfIndex, shelfIndex - 1]) {
			const upperShelf = shelfList[upperIndex];
			const lowerShelf = shelfList[upperIndex + 1];
			if (upperShelf !== undefined && lowerShelf !== undefined && upperShelf.itemCount === 0 && lowerShelf.itemCount === 0) {
				upperShelf.height += lowerShelf.height;
				shelfList.splice(upperIndex + 1, 1);
			}
		}
		const lastShelf = shelfList[shelfList.length - 1];
		if (lastShelf.itemCount === 0) {
			shelfList.pop();
			this.#usedHeight = lastShelf.y;
		}
	}
}

//==============================================================================
// 선반 높이를 눈금에 맞추기.
//==============================================================================
/**
 * @param { number } height 높이.
 * @returns { number } 눈금의 배수로 올린 높이.
 */
function alignShelfHeight(height) {
	return System.Math.ceil(height / SHELF_HEIGHT_STEP) * SHELF_HEIGHT_STEP;
}


//==============================================================================
// 실행 중 아틀라스. (따로따로 읽은 작은 그림들을 텍스처 몇 장에 모아 그리기 묶음을 잇는다, Graphic.setDynamicAtlasEnabled 가 켠다)
// - 코코스의 Dynamic Atlas, 유니티 UI Toolkit 의 동적 아틀라스와 같은 자리다.
// - 그림은 처음 그릴 때 들어온다. 지금 길(ImageTextureCache)로 올린 텍스처에서 GPU 로 옮기므로 화소가 그대로이고, 둘레에는 가장자리 화소를 늘려 붙인다. (옆 그림이 새지 않게)
// - 자리가 모자라면 사라진 그림과 한동안 그리지 않은 그림을 놓고, 그래도 모자라면 새 장을 짓고, 장도 다 찼으면 모으지 않는다. (그 그림은 지금처럼 따로 그린다)
// - 자리를 놓으면 알리는 함수를 부른다. (Graphic 이 옛 자리를 적어 둔 기하 캐시를 잊는다)
//==============================================================================
export class DynamicAtlas extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { (texture: WebGLTexture) => void } */ #textureBinder; // 텍스처를 묶는 함수. (주인 Graphic 이 묶은 텍스처를 기억한다)
	/** @private @type { () => void } */ #releaseCallback; // 자리를 놓았을 때 부르는 함수.
	/** @private @type { number } */ #pageSize;
	/** @private @type { Array<{ texture: WebGLTexture, packer: AtlasShelfPacker }> } */ #pageList;
	/** @private @type { WeakMap<object, object> } */ #entryTable; // 그림 -> 자리.
	/** @private @type { Set<object> } */ #entrySet; // 모은 자리 모두. ({ imageReference, page, texture, x, y, width, height, padding, lastUsedFrame })
	/** @private @type { number } */ #retryFrame; // 자리가 없던 뒤로 다시 해 볼 프레임. (프레임마다 헛되이 찾지 않게)
	/** @private @type { WebGLProgram | null | undefined } */ #copyProgram; // 옮기는 프로그램. (처음 쓸 때 짓는다, 짓지 못했으면 null)
	/** @private @type { WebGLUniformLocation | null } */ #sourceRectLocation;
	/** @private @type { WebGLVertexArrayObject | null } */ #emptyVertexArray; // 정점 속성 없는 버텍스 어레이.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { WebGL2RenderingContext } webGL2RenderingContext
	 * @param { number } pageSize 한 장의 크기. (화소, 기기 한도로 자른다)
	 * @param { (texture: WebGLTexture) => void } textureBinder 텍스처를 묶는 함수.
	 * @param { () => void } releaseCallback 자리를 놓았을 때 부르는 함수.
	 */
	constructor(webGL2RenderingContext, pageSize, textureBinder, releaseCallback) {
		super();
		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#textureBinder = textureBinder;
		this.#releaseCallback = releaseCallback;
		const maximumTextureSize = webGL2RenderingContext.getParameter(webGL2RenderingContext.MAX_TEXTURE_SIZE);
		this.#pageSize = System.Math.max(MINIMUM_PAGE_SIZE, System.Math.min(pageSize, maximumTextureSize));
		this.#pageList = [];
		this.#entryTable = new System.WeakMap();
		this.#entrySet = new System.Set();
		this.#retryFrame = 0;
		this.#copyProgram = undefined;
		this.#sourceRectLocation = null;
		this.#emptyVertexArray = null;
	}

	//==============================================================================
	// 모을 수 있는 그림인지. (그림 요소와 ImageBitmap 만, 캔버스는 내용이 바뀔 수 있고 렌더 타깃 그림과 압축 그림은 제 텍스처가 있다)
	// - 크기를 바꿔 놓은 그림 요소(width 속성이나 CSS)는 텍스처의 크기와 달라 모으지 않는다.
	//==============================================================================
	/**
	 * @param { object } image 그림.
	 * @param { number } maximumImageSize 모을 그림의 긴 쪽 한도. (화소)
	 * @returns { boolean } 모을 수 있으면 참.
	 */
	static isAtlasImage(image, maximumImageSize) {
		const width = image.width;
		const height = image.height;
		if (!(width > 0 && height > 0 && width <= maximumImageSize && height <= maximumImageSize)) {
			return false;
		}
		if (typeof System.HTMLImageElement === "function" && image instanceof System.HTMLImageElement) {
			return image.naturalWidth === width && image.naturalHeight === height;
		}
		return typeof System.ImageBitmap === "function" && image instanceof System.ImageBitmap;
	}

	//==============================================================================
	// 그림의 자리 찾기. (없으면 null, 쓴 프레임을 적는다)
	//==============================================================================
	/**
	 * @param { object } image 그림.
	 * @param { number } frameNumber 지금 프레임 번호.
	 * @returns { object | null } 자리. ({ texture, x, y, width, height })
	 */
	findEntry(image, frameNumber) {
		const entry = this.#entryTable.get(image);
		if (entry === undefined) {
			return null;
		}
		entry.lastUsedFrame = frameNumber;
		return entry;
	}

	//==============================================================================
	// 그림 모으기. (자리를 받아 텍스처에서 옮긴다)
	//==============================================================================
	/**
	 * @param { object } image 그림. (isAtlasImage 가 참인 것)
	 * @param { number } frameNumber 지금 프레임 번호.
	 * @param { import("./imagetexturecache.js").ImageTextureCache } imageTextureCache 그림을 올릴 저장소. (이 그림만 하러 올렸으면 옮긴 뒤 지운다)
	 * @returns { object | null } 자리. (자리가 없거나 올리지 못하면 null)
	 */
	insert(image, frameNumber, imageTextureCache) {
		if (frameNumber < this.#retryFrame || this.getCopyProgram() === null) {
			return null;
		}
		const padding = readAtlasPadding(image.width, image.height);
		const paddedWidth = image.width + padding * 2;
		const paddedHeight = image.height + padding * 2;
		if (paddedWidth > this.#pageSize || paddedHeight > this.#pageSize) {
			return null;
		}
		const isTextureKept = imageTextureCache.hasTexture(image);
		const sourceTexture = imageTextureCache.getTexture(image, true, false);
		if (sourceTexture === null) {
			return null;
		}
		const slot = this.allocateSlot(paddedWidth, paddedHeight, frameNumber);
		if (slot === null) {
			this.#retryFrame = frameNumber + UNUSED_FRAME_COUNT;
			return null;
		}
		const entry = { imageReference: new System.WeakRef(image), page: slot.page, texture: slot.page.texture, x: slot.x + padding, y: slot.y + padding, width: image.width, height: image.height, padding: padding, lastUsedFrame: frameNumber };
		this.copyTexture(sourceTexture, entry);
		if (!isTextureKept) {
			imageTextureCache.releaseTexture(image);
		}
		this.#entryTable.set(image, entry);
		this.#entrySet.add(entry);
		return entry;
	}

	//==============================================================================
	// 사라진 그림의 자리를 놓고 빈 장 지우기. (Graphic 이 가끔 부른다)
	//==============================================================================
	sweep() {
		const isReleased = this.releaseEntries((entry) => entry.imageReference.deref() === undefined);
		if (!isReleased) {
			return;
		}
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		this.#pageList = this.#pageList.filter((page) => {
			if (page.packer.isEmpty()) {
				webGL2RenderingContext.deleteTexture(page.texture);
				return false;
			}
			return true;
		});
	}

	//==============================================================================
	// 모두 지우기.
	//==============================================================================
	destroy() {
		// 쌓인 묶음이 지울 텍스처를 읽을 수 있어 먼저 알린다.
		this.#releaseCallback();
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		for (const page of this.#pageList) {
			webGL2RenderingContext.deleteTexture(page.texture);
		}
		if (this.#copyProgram) {
			webGL2RenderingContext.deleteProgram(this.#copyProgram);
			webGL2RenderingContext.deleteVertexArray(this.#emptyVertexArray);
		}
		this.#pageList = [];
		this.#entryTable = new System.WeakMap();
		this.#entrySet.clear();
		this.#copyProgram = undefined;
	}

	//==============================================================================
	// 한 장의 크기 반환.
	//==============================================================================
	/**
	 * @returns { number } 크기. (화소, 기기 한도로 자른 값)
	 */
	getPageSize() {
		return this.#pageSize;
	}

	//==============================================================================
	// 장 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 장 수.
	 */
	getPageCount() {
		return this.#pageList.length;
	}

	//==============================================================================
	// 모은 그림 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 그림 수.
	 */
	getImageCount() {
		return this.#entrySet.size;
	}

	//==============================================================================
	// 자리 받기. (있는 장, 안 쓰는 그림을 놓은 뒤의 있는 장, 새 장 차례)
	//==============================================================================
	/**
	 * @private
	 * @param { number } width 둘레까지의 너비.
	 * @param { number } height 둘레까지의 높이.
	 * @param { number } frameNumber 지금 프레임 번호.
	 * @returns { { page: object, x: number, y: number } | null } 자리.
	 */
	allocateSlot(width, height, frameNumber) {
		let slot = this.findSlot(width, height);
		if (slot === null) {
			const isReleased = this.releaseEntries((entry) => entry.lastUsedFrame + UNUSED_FRAME_COUNT < frameNumber || entry.imageReference.deref() === undefined);
			if (isReleased) {
				slot = this.findSlot(width, height);
			}
		}
		if (slot === null && this.#pageList.length < MAXIMUM_PAGE_COUNT) {
			this.createPage();
			slot = this.findSlot(width, height);
		}
		return slot;
	}

	//==============================================================================
	// 있는 장에서 자리 찾기.
	//==============================================================================
	/**
	 * @private
	 * @param { number } width 너비.
	 * @param { number } height 높이.
	 * @returns { { page: object, x: number, y: number } | null } 자리.
	 */
	findSlot(width, height) {
		for (const page of this.#pageList) {
			const position = page.packer.allocate(width, height);
			if (position !== null) {
				return { page: page, x: position.x, y: position.y };
			}
		}
		return null;
	}

	//==============================================================================
	// 고른 자리들 놓기. (하나라도 놓았으면 알린다)
	//==============================================================================
	/**
	 * @private
	 * @param { (entry: object) => boolean } isReleasable 놓을 자리인지.
	 * @returns { boolean } 놓은 것이 있으면 참.
	 */
	releaseEntries(isReleasable) {
		let isReleased = false;
		for (const entry of this.#entrySet) {
			if (!isReleasable(entry)) {
				continue;
			}
			entry.page.packer.release(entry.x - entry.padding, entry.y - entry.padding, entry.width + entry.padding * 2);
			this.#entrySet.delete(entry);
			const image = entry.imageReference.deref();
			if (image !== undefined) {
				this.#entryTable.delete(image);
			}
			isReleased = true;
		}
		if (isReleased) {
			this.#releaseCallback();
		}
		return isReleased;
	}

	//==============================================================================
	// 새 장 짓기.
	//==============================================================================
	/**
	 * @private
	 */
	createPage() {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const texture = webGL2RenderingContext.createTexture();
		this.#textureBinder(texture);
		webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, webGL2RenderingContext.RGBA8, this.#pageSize, this.#pageSize, 0, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, null);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MIN_FILTER, webGL2RenderingContext.LINEAR);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MAG_FILTER, webGL2RenderingContext.LINEAR);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_S, webGL2RenderingContext.CLAMP_TO_EDGE);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_T, webGL2RenderingContext.CLAMP_TO_EDGE);
		this.#pageList.push({ texture: texture, packer: new AtlasShelfPacker(this.#pageSize, this.#pageSize) });
	}

	//==============================================================================
	// 텍스처를 자리에 옮기기. (둘레는 가장자리 화소를 늘린다, 화소 값을 그대로 옮긴다)
	// - 바꾼 GL 상태는 모두 앞 상태로 되돌린다. (주인 Graphic 의 상태 기억과 어긋나지 않게, 지금 유닛의 텍스처는 묶는 함수가 안다)
	//==============================================================================
	/**
	 * @private
	 * @param { WebGLTexture } sourceTexture 그림의 텍스처.
	 * @param { object } entry 옮길 자리.
	 */
	copyTexture(sourceTexture, entry) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const activeTextureUnit = webGL2RenderingContext.getParameter(webGL2RenderingContext.ACTIVE_TEXTURE) - webGL2RenderingContext.TEXTURE0;
		const previousProgram = webGL2RenderingContext.getParameter(webGL2RenderingContext.CURRENT_PROGRAM);
		const previousVertexArray = webGL2RenderingContext.getParameter(webGL2RenderingContext.VERTEX_ARRAY_BINDING);
		const previousDrawFramebuffer = webGL2RenderingContext.getParameter(webGL2RenderingContext.DRAW_FRAMEBUFFER_BINDING);
		const previousReadFramebuffer = webGL2RenderingContext.getParameter(webGL2RenderingContext.READ_FRAMEBUFFER_BINDING);
		const previousViewport = webGL2RenderingContext.getParameter(webGL2RenderingContext.VIEWPORT);
		const previousColorMask = webGL2RenderingContext.getParameter(webGL2RenderingContext.COLOR_WRITEMASK);
		const capabilityList = COPY_DISABLED_CAPABILITY_NAME_LIST.map((capabilityName) => webGL2RenderingContext[capabilityName]);
		const enabledList = capabilityList.map((capability) => webGL2RenderingContext.isEnabled(capability));

		this.#textureBinder(sourceTexture);
		const framebuffer = webGL2RenderingContext.createFramebuffer();
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, framebuffer);
		webGL2RenderingContext.framebufferTexture2D(webGL2RenderingContext.FRAMEBUFFER, webGL2RenderingContext.COLOR_ATTACHMENT0, webGL2RenderingContext.TEXTURE_2D, entry.texture, 0);
		for (const capability of capabilityList) {
			webGL2RenderingContext.disable(capability);
		}
		webGL2RenderingContext.colorMask(true, true, true, true);
		webGL2RenderingContext.viewport(entry.x - entry.padding, entry.y - entry.padding, entry.width + entry.padding * 2, entry.height + entry.padding * 2);
		webGL2RenderingContext.useProgram(this.#copyProgram);
		webGL2RenderingContext.uniform1i(webGL2RenderingContext.getUniformLocation(this.#copyProgram, "sourceImage"), activeTextureUnit);
		webGL2RenderingContext.uniform4i(this.#sourceRectLocation, entry.x, entry.y, entry.width - 1, entry.height - 1);
		webGL2RenderingContext.bindVertexArray(this.#emptyVertexArray);
		webGL2RenderingContext.drawArrays(webGL2RenderingContext.TRIANGLES, 0, 3);

		// 앞 상태로 되돌리기.
		webGL2RenderingContext.bindVertexArray(previousVertexArray);
		webGL2RenderingContext.useProgram(previousProgram);
		webGL2RenderingContext.viewport(previousViewport[0], previousViewport[1], previousViewport[2], previousViewport[3]);
		webGL2RenderingContext.colorMask(previousColorMask[0], previousColorMask[1], previousColorMask[2], previousColorMask[3]);
		capabilityList.forEach((capability, capabilityIndex) => {
			if (enabledList[capabilityIndex]) {
				webGL2RenderingContext.enable(capability);
			}
		});
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.DRAW_FRAMEBUFFER, previousDrawFramebuffer);
		webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.READ_FRAMEBUFFER, previousReadFramebuffer);
		webGL2RenderingContext.deleteFramebuffer(framebuffer);
	}

	//==============================================================================
	// 옮기는 프로그램. (처음 부를 때 짓고 둔다, 짓지 못하면 null)
	//==============================================================================
	/**
	 * @private
	 * @returns { WebGLProgram | null }
	 */
	getCopyProgram() {
		if (this.#copyProgram !== undefined) {
			return this.#copyProgram;
		}
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		const program = webGL2RenderingContext.createProgram();
		for (const [shaderType, shaderSource] of [[webGL2RenderingContext.VERTEX_SHADER, COPY_VERTEX_SHADER_SOURCE], [webGL2RenderingContext.FRAGMENT_SHADER, COPY_FRAGMENT_SHADER_SOURCE]]) {
			const shader = webGL2RenderingContext.createShader(shaderType);
			webGL2RenderingContext.shaderSource(shader, shaderSource);
			webGL2RenderingContext.compileShader(shader);
			webGL2RenderingContext.attachShader(program, shader);
			webGL2RenderingContext.deleteShader(shader);
		}
		webGL2RenderingContext.linkProgram(program);
		const isLinked = webGL2RenderingContext.getProgramParameter(program, webGL2RenderingContext.LINK_STATUS) === true;
		if (!isLinked) {
			webGL2RenderingContext.deleteProgram(program);
			this.#copyProgram = null;
			return null;
		}
		this.#copyProgram = program;
		this.#sourceRectLocation = webGL2RenderingContext.getUniformLocation(program, "sourceRect");
		this.#emptyVertexArray = webGL2RenderingContext.createVertexArray();
		return program;
	}
}
