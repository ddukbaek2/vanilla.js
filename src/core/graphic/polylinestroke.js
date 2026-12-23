//==============================================================================
// 폴리라인 선의 정점 짓기. (Graphic.drawPolyline 이 쓴다, 러스트 판 core/polylinestroke.rs)
// - 선분마다 쿼드 하나를 쓰고, 꺾인 곳은 이웃한 두 쿼드가 꼭짓점을 나눠 가져 틈도 겹침도 없다. (비치는 색이 두 번 칠해지지 않는다)
// - 이음은 Canvas2D 의 lineJoin miter 와 같다. 바깥쪽은 뾰족하게 잇고, 뾰족한 끝이 굵기의 반의 10 배(miterLimit 의 처음 값)를 넘게 꺾이면 깎아 잇는다. (세모 하나를 더한다)
// - 굵기에 견줘 선분이 짧으면 안쪽 가장자리에서 그 선분이 접힌다. 같은 쪽으로 이어 꺾인 곳의 접힌 선분은 그쪽 가장자리에서 빼고, 남은 이웃 선분의 가장자리 선이 만나는 점에 꼭짓점을 모은다.
//   안쪽이 모두 메워진 볼록한 닫힌 선(굵기보다 작은 원, 사각형)은 가운데 한 점에 모은다.
// - 그래도 안 되는 곳(거의 되돌아가며 선분이 굵기에 견줘 짧거나, 굵기보다 짧은 선분들이 이쪽저쪽으로 꺾인 곳)은 안쪽 꼭짓점만 나눠 갖지 않고 선분마다 곧게 끊는다. 그 자리의 안쪽은 겹친다.
//   이웃하지 않은 두 선분이 가로지르거나 나란히 겹치는 곳도 겹친 채다.
// - 칸은 고쳐 쓴다. (선마다 배열을 새로 만들지 않는다)
//==============================================================================
const System = globalThis;
import { Object } from "../../base/object.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const FLOATS_PER_VERTEX = 4; // x, y, u, v
const VERTICES_PER_QUAD = 6; // 선분 하나의 정점 수.
const VERTICES_PER_TRIANGLE = 3; // 이음의 바깥쪽을 메우는 세모 하나의 정점 수.
const WHITE_TEXTURE_COORDINATE = 0.5; // 흰 텍스처의 가운데.
const JOINT_OPEN = 0; // 열린 선의 끝. (이을 이웃이 없다)
const JOINT_MITER = 1; // 뾰족하게 잇는다. (양쪽 꼭짓점을 두 선분이 나눠 갖는다)
const JOINT_BEVEL = 2; // 깎아 잇는다. (안쪽 꼭짓점만 나눠 갖고 바깥쪽은 세모로 메운다)
export const MITER_MINIMUM_COSINE = -0.98; // 뾰족하게 잇는 꺾임 한도. (앞뒤 방향의 내적, 2 / miterLimit^2 - 1, miterLimit 은 Canvas2D 의 처음 값 10)
const TURN_MINIMUM_VALUE = 1e-12; // 앞뒤 방향의 내적 + 1 이 이보다 작으면 되돌아가는 것으로 본다.
const TURN_MAXIMUM_TANGENT = 1e12; // 되돌아가는 이음의 꺾임 반각 탄젠트.
const FOLD_TOLERANCE = 1e-9; // 접힘으로 보지 않는 길이. (굵기의 반에 견준 몫, 셈 오차)
const PARALLEL_MAXIMUM_SINE = 1e-9; // 두 방향의 외적이 이보다 작으면 가장자리 선이 만나지 않는 것으로 본다.
const FLOATS_PER_JOINT = 8; // 왼쪽(앞 선분의 끝 x, y, 뒤 선분의 처음 x, y), 오른쪽(같은 차례)


//==============================================================================
// 폴리라인 선의 정점 짓기.
//==============================================================================
export class PolylineStroke extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { Vector2[] } */ #points;
	/** @private @type { number } */ #halfSize;
	/** @private @type { boolean } */ #isClosed;
	/** @private @type { number } */ #segmentCount;
	/** @private @type { number } */ #jointCount;
	/** @private @type { number } */ #endExtension; // 열린 끝을 선 방향으로 늘이는 길이. (두 점의 닫힌 선만 굵기의 반)
	/** @private @type { number } */ #vertexCount;
	/** @private @type { Float64Array } */ #directionXList;
	/** @private @type { Float64Array } */ #directionYList;
	/** @private @type { Float64Array } */ #lengthList;
	/** @private @type { Uint8Array } */ #jointKindList;
	/** @private @type { Float64Array } */ #cosineList; // 이음 앞뒤 방향의 내적.
	/** @private @type { Float64Array } */ #tangentList; // 이음에서 꺾인 각의 반의 탄젠트. (왼쪽 가장자리가 안쪽이면 양수)
	/** @private @type { Float64Array } */ #cornerData; // 이음마다 FLOATS_PER_JOINT 칸.
	/** @private @type { number[] } */ #stackSegmentList; // 한쪽 가장자리에 남은 선분. (바퀴를 센 번호, 번호가 건너뛰면 그 사이 선분은 접혀 뺀 것이다)
	/** @private @type { number[] } */ #stackStartList; // 남은 선분의 가장자리가 시작하는 자리. (선분의 처음 점에서 잰 길이)
	/** @private @type { number[] } */ #stackPointXList; // 앞에 남은 선분의 가장자리 선과 만나는 점. (번호가 건너뛴 것만 쓴다)
	/** @private @type { number[] } */ #stackPointYList;
	/** @private @type { boolean } */ #isEveryFoldResolved; // 훑은 가장자리에서 끊은 이음이 없는지.

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @construct
	 */
	constructor() {
		super();
		this.#points = [];
		this.#halfSize = 0;
		this.#isClosed = false;
		this.#segmentCount = 0;
		this.#jointCount = 0;
		this.#endExtension = 0;
		this.#vertexCount = 0;
		this.#stackSegmentList = [];
		this.#stackStartList = [];
		this.#stackPointXList = [];
		this.#stackPointYList = [];
		this.#isEveryFoldResolved = true;
		this.reserve(64);
	}

	//==============================================================================
	// 이음 수만큼의 칸 마련.
	//==============================================================================
	/**
	 * @private
	 * @param { number } jointCount 이음 수.
	 */
	reserve(jointCount) {
		if (this.#jointKindList !== undefined && this.#jointKindList.length >= jointCount) {
			return;
		}
		const capacity = this.#jointKindList === undefined ? jointCount : System.Math.max(jointCount, this.#jointKindList.length * 2);
		this.#directionXList = new System.Float64Array(capacity);
		this.#directionYList = new System.Float64Array(capacity);
		this.#lengthList = new System.Float64Array(capacity);
		this.#jointKindList = new System.Uint8Array(capacity);
		this.#cosineList = new System.Float64Array(capacity);
		this.#tangentList = new System.Float64Array(capacity);
		this.#cornerData = new System.Float64Array(capacity * FLOATS_PER_JOINT);
	}

	//==============================================================================
	// 선 하나의 이음 꼭짓점을 셈한다. (이웃한 점이 모두 떨어진 목록을 받는다)
	//==============================================================================
	/**
	 * @param { Vector2[] } points 선이 지날 점 목록. (2 개 이상, 이웃한 점이 겹치지 않는다)
	 * @param { number } halfSize 선 굵기의 반.
	 * @param { boolean } isClosed 참이면 마지막 점과 첫 점을 잇는다. (두 점이면 같은 자리를 오가므로 양 끝을 늘인 선분 하나)
	 * @returns { number } 선분 수.
	 */
	build(points, halfSize, isClosed) {
		const pointCount = points.length;
		this.#points = points;
		this.#halfSize = System.Math.abs(halfSize);
		this.#isClosed = isClosed && pointCount > 2;
		this.#endExtension = isClosed && pointCount === 2 ? this.#halfSize : 0;
		this.#segmentCount = this.#isClosed ? pointCount : pointCount - 1;
		this.#jointCount = pointCount;
		this.reserve(pointCount);

		const directionXList = this.#directionXList;
		const directionYList = this.#directionYList;
		const segmentCount = this.#segmentCount;
		for (let segmentIndex = 0; segmentIndex < segmentCount; ++segmentIndex) {
			const startPosition = points[segmentIndex];
			const endPosition = points[(segmentIndex + 1) % pointCount];
			const deltaX = endPosition.x - startPosition.x;
			const deltaY = endPosition.y - startPosition.y;
			const length = System.Math.sqrt(deltaX * deltaX + deltaY * deltaY);
			directionXList[segmentIndex] = deltaX / length;
			directionYList[segmentIndex] = deltaY / length;
			this.#lengthList[segmentIndex] = length;
		}
		for (let jointIndex = 0; jointIndex < pointCount; ++jointIndex) {
			if (!this.#isClosed && (jointIndex === 0 || jointIndex === segmentCount)) {
				this.#jointKindList[jointIndex] = JOINT_OPEN;
				continue;
			}
			const previousIndex = jointIndex === 0 ? segmentCount - 1 : jointIndex - 1;
			const cosine = directionXList[previousIndex] * directionXList[jointIndex] + directionYList[previousIndex] * directionYList[jointIndex];
			const sine = directionXList[previousIndex] * directionYList[jointIndex] - directionYList[previousIndex] * directionXList[jointIndex];
			this.#cosineList[jointIndex] = cosine;
			this.#tangentList[jointIndex] = 1 + cosine > TURN_MINIMUM_VALUE ? sine / (1 + cosine) : (sine < 0 ? -TURN_MAXIMUM_TANGENT : TURN_MAXIMUM_TANGENT);
			this.#jointKindList[jointIndex] = cosine < MITER_MINIMUM_COSINE ? JOINT_BEVEL : JOINT_MITER;
		}
		this.writeCorners();
		for (let side = 1; side >= -1; side -= 2) {
			if (this.isSideFolded(side)) {
				this.resolveSide(side);
			}
		}
		return segmentCount;
	}

	//==============================================================================
	// 이음에서 한쪽 가장자리가 선분의 끝 밖으로 나는 길이. (꺾인 안쪽이면 음수, 열린 끝이면 0)
	//==============================================================================
	/**
	 * @private
	 * @param { number } jointIndex 이음.
	 * @param { number } side 왼쪽이면 1, 오른쪽이면 -1.
	 * @returns { number } 길이.
	 */
	readReach(jointIndex, side) {
		const jointKind = this.#jointKindList[jointIndex];
		if (jointKind === JOINT_OPEN) {
			return 0;
		}
		const reach = -side * this.#halfSize * this.#tangentList[jointIndex];
		return jointKind === JOINT_BEVEL && reach > 0 ? 0 : reach;
	}

	//==============================================================================
	// 모든 이음의 꼭짓점을 적는다. (접힘을 보지 않은 자리)
	//==============================================================================
	/**
	 * @private
	 */
	writeCorners() {
		const points = this.#points;
		const directionXList = this.#directionXList;
		const directionYList = this.#directionYList;
		const cornerData = this.#cornerData;
		const halfSize = this.#halfSize;
		const segmentCount = this.#segmentCount;
		for (let jointIndex = 0; jointIndex < this.#jointCount; ++jointIndex) {
			const positionX = points[jointIndex].x;
			const positionY = points[jointIndex].y;
			const offset = jointIndex * FLOATS_PER_JOINT;
			const previousIndex = jointIndex === 0 ? segmentCount - 1 : jointIndex - 1;
			const nextIndex = jointIndex === segmentCount ? 0 : jointIndex;
			if (this.#jointKindList[jointIndex] === JOINT_MITER) {
				const scale = halfSize / (1 + this.#cosineList[jointIndex]);
				const offsetX = -(directionYList[previousIndex] + directionYList[nextIndex]) * scale;
				const offsetY = (directionXList[previousIndex] + directionXList[nextIndex]) * scale;
				cornerData[offset] = positionX + offsetX;
				cornerData[offset + 1] = positionY + offsetY;
				cornerData[offset + 2] = cornerData[offset];
				cornerData[offset + 3] = cornerData[offset + 1];
				cornerData[offset + 4] = positionX - offsetX;
				cornerData[offset + 5] = positionY - offsetY;
				cornerData[offset + 6] = cornerData[offset + 4];
				cornerData[offset + 7] = cornerData[offset + 5];
				continue;
			}
			for (const side of [1, -1]) {
				const sideOffset = side === 1 ? offset : offset + 4;
				const extension = this.readReach(jointIndex, side) + this.#endExtension;
				const endX = positionX + directionXList[previousIndex] * extension;
				const endY = positionY + directionYList[previousIndex] * extension;
				cornerData[sideOffset] = endX - directionYList[previousIndex] * halfSize * side;
				cornerData[sideOffset + 1] = endY + directionXList[previousIndex] * halfSize * side;
				if (extension < 0) {
					// 깎아 잇는 이음의 안쪽은 두 선분이 같은 꼭짓점을 쓴다.
					cornerData[sideOffset + 2] = cornerData[sideOffset];
					cornerData[sideOffset + 3] = cornerData[sideOffset + 1];
					continue;
				}
				const startX = positionX - directionXList[nextIndex] * extension;
				const startY = positionY - directionYList[nextIndex] * extension;
				cornerData[sideOffset + 2] = startX - directionYList[nextIndex] * halfSize * side;
				cornerData[sideOffset + 3] = startY + directionXList[nextIndex] * halfSize * side;
			}
		}
	}

	//==============================================================================
	// 한쪽 가장자리에서 접힌 선분이 있는지. (양 끝에서 안쪽으로 든 길이의 합이 선분보다 길다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } side 왼쪽이면 1, 오른쪽이면 -1.
	 * @returns { boolean } 접힌 선분이 있으면 참.
	 */
	isSideFolded(side) {
		const minimumLength = -FOLD_TOLERANCE * this.#halfSize;
		let startReach = this.readReach(0, side);
		for (let segmentIndex = 0; segmentIndex < this.#segmentCount; ++segmentIndex) {
			const endReach = this.readReach(segmentIndex + 1 === this.#jointCount ? 0 : segmentIndex + 1, side);
			if (this.#lengthList[segmentIndex] + startReach + endReach < minimumLength) {
				return true;
			}
			startReach = endReach;
		}
		return false;
	}

	//==============================================================================
	// 한쪽 가장자리를 훑어 접힌 선분을 뺀다.
	// - 선분을 차례로 쌓으며, 맨 위 선분의 가장자리가 다음 선분과 만나는 점에서 뒤집히면 그 선분을 뺀다. 뺀 선분의 이음 꼭짓점은 남은 두 이웃의 가장자리 선이 만나는 점에 모은다.
	// - 닫힌 선은 세 바퀴를 훑어 가운데 바퀴의 결과만 쓴다. (어느 선분에서 시작해도 같다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } side 왼쪽이면 1, 오른쪽이면 -1.
	 */
	resolveSide(side) {
		const segmentCount = this.#segmentCount;
		const minimumLength = -FOLD_TOLERANCE * this.#halfSize;
		const stepCount = this.#isClosed ? segmentCount * 3 : segmentCount;
		this.#isEveryFoldResolved = true;
		this.startStack(0, this.#isClosed ? -Infinity : 0);
		for (let step = 1; step < stepCount; ++step) {
			this.pushSegment(step, side, minimumLength);
		}
		if (!this.#isClosed) {
			// 마지막에 남은 선분의 가장자리가 열린 끝까지 닿아야 한다.
			const topIndex = this.#stackSegmentList.length - 1;
			if (this.#lengthList[this.#stackSegmentList[topIndex]] - this.#stackStartList[topIndex] < minimumLength) {
				this.cutSide(segmentCount, side, minimumLength);
			}
		}
		this.writeGatheredCorners(side);
		if (!this.#isEveryFoldResolved) {
			this.gatherConvexSide(side);
		}
	}

	//==============================================================================
	// 남은 선분을 비우고 선분 하나로 다시 시작한다.
	//==============================================================================
	/**
	 * @private
	 * @param { number } step 선분. (바퀴를 센 번호)
	 * @param { number } startLength 그 선분의 가장자리가 시작하는 자리.
	 */
	startStack(step, startLength) {
		this.#stackSegmentList.length = 1;
		this.#stackStartList.length = 1;
		this.#stackPointXList.length = 1;
		this.#stackPointYList.length = 1;
		this.#stackSegmentList[0] = step;
		this.#stackStartList[0] = startLength;
		this.#stackPointXList[0] = 0;
		this.#stackPointYList[0] = 0;
	}

	//==============================================================================
	// 다음 선분을 쌓는다. (그 선분과 만나며 뒤집히는 앞 선분들을 먼저 뺀다, 양 끝이 모두 이쪽으로 꺾인 선분만 뺄 수 있다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } step 쌓을 선분. (바퀴를 센 번호)
	 * @param { number } side 왼쪽이면 1, 오른쪽이면 -1.
	 * @param { number } minimumLength 접힘으로 보지 않는 가장 짧은 길이.
	 */
	pushSegment(step, side, minimumLength) {
		const directionXList = this.#directionXList;
		const directionYList = this.#directionYList;
		const stackSegmentList = this.#stackSegmentList;
		const segmentCount = this.#segmentCount;
		const sideSize = this.#halfSize * side;
		const segmentIndex = step % segmentCount;
		const reach = this.readReach(segmentIndex, side);
		while (true) {
			const topIndex = stackSegmentList.length - 1;
			const topSegmentIndex = stackSegmentList[topIndex] % segmentCount;
			let endLength = 0;
			let startLength = 0;
			let pointX = 0;
			let pointY = 0;
			if (stackSegmentList[topIndex] === step - 1) {
				endLength = this.#lengthList[topSegmentIndex] + reach;
				startLength = -reach;
			}
			else {
				// 사이의 선분을 뺐으면 두 가장자리 선이 만나는 점. (만나지 않거나 만나는 점이 두 선분의 밖이면 풀지 못한다)
				const topDirectionX = directionXList[topSegmentIndex];
				const topDirectionY = directionYList[topSegmentIndex];
				const directionX = directionXList[segmentIndex];
				const directionY = directionYList[segmentIndex];
				const sine = topDirectionX * directionY - topDirectionY * directionX;
				const topPosition = this.#points[topSegmentIndex];
				const position = this.#points[segmentIndex];
				const topX = topPosition.x - topDirectionY * sideSize;
				const topY = topPosition.y + topDirectionX * sideSize;
				const deltaX = position.x - directionY * sideSize - topX;
				const deltaY = position.y + directionX * sideSize - topY;
				endLength = (deltaX * directionY - deltaY * directionX) / sine;
				startLength = (deltaX * topDirectionY - deltaY * topDirectionX) / sine;
				if (side * sine <= PARALLEL_MAXIMUM_SINE || endLength - this.#lengthList[topSegmentIndex] > -minimumLength || startLength < minimumLength) {
					this.cutSide(step, side, minimumLength);
					return;
				}
				pointX = topX + topDirectionX * endLength;
				pointY = topY + topDirectionY * endLength;
			}
			if (!(endLength - this.#stackStartList[topIndex] < minimumLength)) {
				stackSegmentList.push(step);
				this.#stackStartList.push(startLength);
				this.#stackPointXList.push(pointX);
				this.#stackPointYList.push(pointY);
				return;
			}
			if (topIndex === 0 || side * this.#tangentList[segmentIndex] < 0 || side * this.#tangentList[topSegmentIndex] < 0) {
				this.cutSide(step, side, minimumLength);
				return;
			}
			stackSegmentList.pop();
			this.#stackStartList.pop();
			this.#stackPointXList.pop();
			this.#stackPointYList.pop();
		}
	}

	//==============================================================================
	// 풀지 못한 곳에서 한쪽 가장자리를 끊는다.
	// - 맨 위에 남은 선분부터 이 이음까지, 이쪽이 안쪽인 이음의 꼭짓점을 두 선분이 나눠 갖지 않고 저마다 곧게 끊긴 귀퉁이를 쓴다. (안쪽이 겹치고, 바깥쪽은 그대로 이어진다)
	// - 끊은 뒤에도 뒤집힌 앞 선분이 있으면 그 앞까지 끊는다. 이 이음의 선분부터 다시 쌓는다.
	//==============================================================================
	/**
	 * @private
	 * @param { number } step 끊을 이음이자 다시 쌓을 선분. (바퀴를 센 번호, 열린 끝이면 선분 수)
	 * @param { number } side 왼쪽이면 1, 오른쪽이면 -1.
	 * @param { number } minimumLength 접힘으로 보지 않는 가장 짧은 길이.
	 */
	cutSide(step, side, minimumLength) {
		const stackSegmentList = this.#stackSegmentList;
		let lastStep = step;
		while (true) {
			const topIndex = stackSegmentList.length - 1;
			const topSegment = stackSegmentList[topIndex];
			for (let jointStep = topSegment + 1; jointStep <= lastStep; ++jointStep) {
				this.writeCutCorner(jointStep, side);
			}
			const endReach = System.Math.max(this.readReach((topSegment + 1) % this.#jointCount, side), 0);
			const endLength = this.#lengthList[topSegment % this.#segmentCount] + endReach;
			if (topIndex === 0 || !(endLength - this.#stackStartList[topIndex] < minimumLength)) {
				break;
			}
			lastStep = topSegment;
			stackSegmentList.pop();
			this.#stackStartList.pop();
			this.#stackPointXList.pop();
			this.#stackPointYList.pop();
		}
		this.#isEveryFoldResolved = false;
		this.writeGatheredCorners(side);
		this.startStack(step, -System.Math.max(this.readReach(step % this.#jointCount, side), 0));
	}

	//==============================================================================
	// 이음의 안쪽 꼭짓점을 두 선분이 저마다 곧게 끊긴 귀퉁이로 적는다. (이쪽이 바깥쪽이거나 열린 끝이면 그대로 둔다)
	//==============================================================================
	/**
	 * @private
	 * @param { number } jointStep 이음. (바퀴를 센 번호)
	 * @param { number } side 왼쪽이면 1, 오른쪽이면 -1.
	 */
	writeCutCorner(jointStep, side) {
		const jointIndex = jointStep % this.#jointCount;
		if (!this.isWrittenStep(jointStep) || this.readReach(jointIndex, side) >= 0) {
			return;
		}
		const cornerData = this.#cornerData;
		const position = this.#points[jointIndex];
		const previousIndex = jointIndex === 0 ? this.#segmentCount - 1 : jointIndex - 1;
		const offset = jointIndex * FLOATS_PER_JOINT + (side === 1 ? 0 : 4);
		const sideSize = this.#halfSize * side;
		cornerData[offset] = position.x - this.#directionYList[previousIndex] * sideSize;
		cornerData[offset + 1] = position.y + this.#directionXList[previousIndex] * sideSize;
		cornerData[offset + 2] = position.x - this.#directionYList[jointIndex] * sideSize;
		cornerData[offset + 3] = position.y + this.#directionXList[jointIndex] * sideSize;
	}

	//==============================================================================
	// 훑은 결과를 적을 이음인지. (닫힌 선은 가운데 바퀴만)
	//==============================================================================
	/**
	 * @private
	 * @param { number } jointStep 이음. (바퀴를 센 번호)
	 * @returns { boolean } 적을 이음이면 참.
	 */
	isWrittenStep(jointStep) {
		return !this.#isClosed || (jointStep >= this.#segmentCount && jointStep < this.#segmentCount * 2);
	}

	//==============================================================================
	// 뺀 선분의 이음 꼭짓점을 남은 이웃의 가장자리 선이 만나는 점으로 적는다.
	//==============================================================================
	/**
	 * @private
	 * @param { number } side 왼쪽이면 1, 오른쪽이면 -1.
	 */
	writeGatheredCorners(side) {
		const stackSegmentList = this.#stackSegmentList;
		for (let stackIndex = 1; stackIndex < stackSegmentList.length; ++stackIndex) {
			if (stackSegmentList[stackIndex] - stackSegmentList[stackIndex - 1] <= 1) {
				continue;
			}
			for (let step = stackSegmentList[stackIndex - 1] + 1; step <= stackSegmentList[stackIndex]; ++step) {
				if (this.isWrittenStep(step)) {
					this.writeSideCorner(step % this.#jointCount, side, this.#stackPointXList[stackIndex], this.#stackPointYList[stackIndex]);
				}
			}
		}
	}

	//==============================================================================
	// 이음의 한쪽 꼭짓점을 두 선분이 나눠 갖는 한 점으로 적는다.
	//==============================================================================
	/**
	 * @private
	 * @param { number } jointIndex 이음.
	 * @param { number } side 왼쪽이면 1, 오른쪽이면 -1.
	 * @param { number } pointX 점.
	 * @param { number } pointY 점.
	 */
	writeSideCorner(jointIndex, side, pointX, pointY) {
		const cornerData = this.#cornerData;
		const offset = jointIndex * FLOATS_PER_JOINT + (side === 1 ? 0 : 4);
		cornerData[offset] = pointX;
		cornerData[offset + 1] = pointY;
		cornerData[offset + 2] = pointX;
		cornerData[offset + 3] = pointY;
	}

	//==============================================================================
	// 안쪽이 모두 메워진 볼록한 닫힌 선이면 그쪽 꼭짓점을 가운데 한 점에 모은다. (굵기보다 작은 원과 사각형)
	//==============================================================================
	/**
	 * @private
	 * @param { number } side 왼쪽이면 1, 오른쪽이면 -1.
	 */
	gatherConvexSide(side) {
		if (!this.#isClosed) {
			return;
		}
		let centerX = 0;
		let centerY = 0;
		for (let jointIndex = 0; jointIndex < this.#jointCount; ++jointIndex) {
			if (side * this.#tangentList[jointIndex] < 0) {
				return;
			}
			centerX += this.#points[jointIndex].x;
			centerY += this.#points[jointIndex].y;
		}
		for (let jointIndex = 0; jointIndex < this.#jointCount; ++jointIndex) {
			this.writeSideCorner(jointIndex, side, centerX / this.#jointCount, centerY / this.#jointCount);
		}
	}

	//==============================================================================
	// 셈한 선의 선분을 정점 버퍼에 들어가는 만큼 적는다. (버퍼가 차면 그리고 이어 부른다)
	//==============================================================================
	/**
	 * @param { Float32Array } vertexData 적을 정점 버퍼. (정점마다 x, y, u, v, 처음부터 적는다)
	 * @param { number } firstSegmentIndex 이번에 처음 적을 선분.
	 * @returns { number } 다음에 이어 적을 선분. (선분 수와 같으면 다 적은 것이다, 적은 정점 수는 getVertexCount)
	 */
	writeVertices(vertexData, firstSegmentIndex) {
		const cornerData = this.#cornerData;
		const vertexCapacity = System.Math.floor(vertexData.length / FLOATS_PER_VERTEX);
		let segmentIndex = firstSegmentIndex;
		this.#vertexCount = 0;
		for (; segmentIndex < this.#segmentCount; ++segmentIndex) {
			const isBevel = this.#jointKindList[segmentIndex] === JOINT_BEVEL;
			if (this.#vertexCount + VERTICES_PER_QUAD + (isBevel ? VERTICES_PER_TRIANGLE : 0) > vertexCapacity) {
				break;
			}

			// 쿼드(삼각형 2개) 기록.
			const start = segmentIndex * FLOATS_PER_JOINT;
			const end = segmentIndex + 1 === this.#jointCount ? 0 : start + FLOATS_PER_JOINT;
			this.writeTriangle(vertexData, cornerData[start + 2], cornerData[start + 3], cornerData[end], cornerData[end + 1], cornerData[start + 6], cornerData[start + 7]);
			this.writeTriangle(vertexData, cornerData[start + 6], cornerData[start + 7], cornerData[end], cornerData[end + 1], cornerData[end + 4], cornerData[end + 5]);
			if (!isBevel) {
				continue;
			}

			// 깎아 잇는 처음 이음의 바깥쪽. (나눠 갖는 안쪽 꼭짓점에서 메우고, 안쪽을 끊었으면 꺾인 점에서 메운다)
			const outer = this.#tangentList[segmentIndex] > 0 ? start + 4 : start;
			const inner = this.#tangentList[segmentIndex] > 0 ? start : start + 4;
			const isShared = cornerData[inner] === cornerData[inner + 2] && cornerData[inner + 1] === cornerData[inner + 3];
			const innerX = isShared ? cornerData[inner] : this.#points[segmentIndex].x;
			const innerY = isShared ? cornerData[inner + 1] : this.#points[segmentIndex].y;
			this.writeTriangle(vertexData, innerX, innerY, cornerData[outer], cornerData[outer + 1], cornerData[outer + 2], cornerData[outer + 3]);
		}
		return segmentIndex;
	}

	//==============================================================================
	// 세모 하나 기록.
	//==============================================================================
	/**
	 * @private
	 * @param { Float32Array } vertexData 적을 정점 버퍼.
	 * @param { number } firstX 첫 점.
	 * @param { number } firstY 첫 점.
	 * @param { number } secondX 둘째 점.
	 * @param { number } secondY 둘째 점.
	 * @param { number } thirdX 셋째 점.
	 * @param { number } thirdY 셋째 점.
	 */
	writeTriangle(vertexData, firstX, firstY, secondX, secondY, thirdX, thirdY) {
		let offset = this.#vertexCount * FLOATS_PER_VERTEX;
		vertexData[offset++] = firstX;
		vertexData[offset++] = firstY;
		vertexData[offset++] = WHITE_TEXTURE_COORDINATE;
		vertexData[offset++] = WHITE_TEXTURE_COORDINATE;
		vertexData[offset++] = secondX;
		vertexData[offset++] = secondY;
		vertexData[offset++] = WHITE_TEXTURE_COORDINATE;
		vertexData[offset++] = WHITE_TEXTURE_COORDINATE;
		vertexData[offset++] = thirdX;
		vertexData[offset++] = thirdY;
		vertexData[offset++] = WHITE_TEXTURE_COORDINATE;
		vertexData[offset++] = WHITE_TEXTURE_COORDINATE;
		this.#vertexCount += VERTICES_PER_TRIANGLE;
	}

	//==============================================================================
	// 마지막 writeVertices 가 적은 정점 수.
	//==============================================================================
	/**
	 * @returns { number } 정점 수.
	 */
	getVertexCount() {
		return this.#vertexCount;
	}
}
