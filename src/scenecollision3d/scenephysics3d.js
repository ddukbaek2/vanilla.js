//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { BodyDefinition3D } from "../physics3d/body3d.js";
import { ShapeDefinition3D } from "../physics3d/shape3d.js";
import { SceneColliderReader3D } from "./scenecolliderreader3d.js";


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 두 자리나 돌림이 같은지.
//==============================================================================
/**
 * @param { object } first - Vector3 나 Quaternion.
 * @param { object } second - 견줄 것.
 * @returns { boolean } 같으면 참.
 * @private
 */
export function isSamePlace(first, second) {
	return first.x === second.x && first.y === second.y && first.z === second.z && first.w === second.w;
}


//==============================================================================
// 씬의 충돌을 물리 세계에 넣기. (Scene3D 의 collider 칸마다 정적 몸 하나, 유니티의 Collider 만 단 물체와 같다)
// - 지은 때 한 번 넣고, 씬을 고친 뒤(물체 옮기기, 지우기, 프리팹 다시 읽기, 지형과 뿌리기 고치기) synchronize 를 부르면 바뀐 물체만 다시 맞춘다.
//   자리나 돌림만 바뀐 것은 몸을 옮기기만 해 모양의 번호가 그대로고, 모양이나 값이 바뀐 것은 다시 짓는다.
// - 모형과 지형을 다 읽은 뒤에 짓는다. (Scene3D.waitUntilReady, 아직 읽지 못한 물체는 빠지고 다음 synchronize 에 들어간다)
// - 심은 것(foliage.types 의 collider)은 심은 칸마다 몸 하나에 하나씩 모양을 단다. 심거나 지운 칸만 다시 짓는다.
// - 광선과 닿음 사건의 모양 번호는 findObject 로 씬의 물체가 된다.
// - 화면에 보이지 않는 물체(isVisible 이 false)도 부딪힌다. 끄려면 collider 의 type 을 none 으로 적는다.
// - 움직이는 물체(동적 몸)는 게임이 짓는다. 이 클래스는 게임이 만든 몸을 건드리지 않는다.
//==============================================================================
/**
 * @example <caption>씬의 바닥에 광선 쏘기</caption>
 * import { PhysicsWorld3D, QueryFilter3D, Scene3D, ScenePhysics3D, Vector3, WorldDefinition3D } from "./vanilla.js";
 *
 * const scene = new Scene3D(document.createElement("canvas").getContext("webgl2"));
 * await scene.addObject({ name: "floor", mesh: { type: "box", width: 20, height: 1, depth: 20 }, position: [0, -0.5, 0], collider: {} });
 * const world = new PhysicsWorld3D(new WorldDefinition3D());
 * const scenePhysics = new ScenePhysics3D(scene, world);
 * const hit = world.castRayClosest(Vector3.create(0, 5, 0), Vector3.create(0, -10, 0), new QueryFilter3D());
 * if (scenePhysics.findObject(hit.shapeId).getName() !== "floor") {
 * 	throw new Error("the ray should hit the floor");
 * }
 * scene.findObject("floor").setSettings({ position: [0, 1.5, 0] });
 * scenePhysics.synchronize();
 * const movedHit = world.castRayClosest(Vector3.create(0, 5, 0), Vector3.create(0, -10, 0), new QueryFilter3D());
 * if (Math.abs(movedHit.point.y - 2) > 0.001) {
 * 	throw new Error("the floor should have moved");
 * }
 * scenePhysics.destroy();
 * scene.destroy();
 */
export class ScenePhysics3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { PhysicsWorld3D } */ #world;
	/** @private @type { SceneColliderReader3D } */ #reader;
	/** @private @type { Map<string, object> } */ #entryTable; // 무리의 열쇠 → 넣은 몸과 모양.
	/** @private @type { Map<number, object> } */ #shapeTable; // 모양의 칸 번호 → { shapeId, object, instanceId }.

	//==============================================================================
	// 생성. (지금 씬의 충돌을 모두 넣는다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { Scene3D } scene - 씬.
	 * @param { PhysicsWorld3D } world - 넣을 물리 세계.
	 */
	constructor(scene, world) {
		super();
		this.#world = world;
		this.#reader = new SceneColliderReader3D(scene);
		this.#entryTable = new System.Map();
		this.#shapeTable = new System.Map();
		this.synchronize();
	}

	//==============================================================================
	// 씬에 맞추기. (바뀐 물체만 다시 짓는다, 물리의 걸음 사이에 부른다)
	// - 지을 수 없는 물체(배율이 0, 납작한 볼록 다면체)가 있으면 그 이름을 적은 오류를 던지고 세계는 앞의 모습 그대로다.
	//==============================================================================
	/**
	 * @returns { number } 넣거나 옮기거나 뺀 몸의 수. (0 이면 바뀐 것이 없다)
	 */
	synchronize() {
		const { groupList } = this.#reader.read();
		const planList = [];
		const replacedList = []; // 모양은 그대로인데 임자가 바뀐 것. (같은 이름으로 다시 넣은 물체, 이름을 맞바꾼 물체)
		const keySet = new System.Set();
		for (const group of groupList) {
			keySet.add(group.key);
			const entry = this.#entryTable.get(group.key);
			const settingsKey = System.JSON.stringify(group.settings);
			if (entry !== undefined && entry.shapeKey === group.shapeKey && entry.settingsKey === settingsKey) {
				if (entry.object !== group.object) {
					replacedList.push({ entry: entry, object: group.object });
				}
				if (!isSamePlace(entry.position, group.position) || !isSamePlace(entry.rotation, group.rotation)) {
					planList.push({ group: group, entry: entry, settingsKey: settingsKey, shapeList: null });
				}
				continue;
			}
			const shapeList = this.#reader.readRecipes(group).map(({ recipe, instanceId }) => ({ geometry: this.#reader.createGeometry(group, recipe), instanceId: instanceId }));
			planList.push({ group: group, entry: entry, settingsKey: settingsKey, shapeList: shapeList });
		}
		for (const { entry, object } of replacedList) {
			entry.object = object;
			for (const shapeId of entry.shapeIdList) {
				this.#shapeTable.get(shapeId.getIndex()).object = object;
			}
		}
		let changeCount = 0;
		for (const [key, entry] of [...this.#entryTable]) {
			if (!keySet.has(key)) {
				this.#removeEntry(key, entry);
				changeCount += 1;
			}
		}
		for (const { group, entry, settingsKey, shapeList } of planList) {
			changeCount += 1;
			if (shapeList === null) {
				entry.position = group.position;
				entry.rotation = group.rotation;
				const body = this.#world.getBody(entry.bodyId);
				if (body !== null) {
					body.setTransform(group.position, group.rotation);
				}
				continue;
			}
			if (entry !== undefined) {
				this.#removeEntry(group.key, entry);
			}
			this.#addEntry(group, settingsKey, shapeList);
		}
		this.#reader.releaseGeometries(new System.Set([...this.#entryTable.values()].map((entry) => entry.shapeKey)));
		return changeCount;
	}

	//==============================================================================
	// 모양이 어느 물체의 것인지 찾기. (광선, 닿음과 센서 사건, 캐릭터의 땅)
	//==============================================================================
	/**
	 * @param { ShapeId3D } shapeId - 모양의 번호.
	 * @returns { SceneObject3D | null } 물체. (게임이 만든 모양이거나 이미 뺀 것이면 null)
	 */
	findObject(shapeId) {
		const owner = this.#findOwner(shapeId);
		return owner !== null ? owner.object : null;
	}

	//==============================================================================
	// 모양이 심은 것 가운데 어느 것인지 찾기. (FoliageData 의 번호, 나무를 베어 낼 때 removeInstances 에 준다)
	//==============================================================================
	/**
	 * @param { ShapeId3D } shapeId - 모양의 번호.
	 * @returns { number | null } 심은 것의 번호. (심은 것이 아니면 null)
	 */
	findFoliageInstance(shapeId) {
		const owner = this.#findOwner(shapeId);
		return owner !== null ? owner.instanceId : null;
	}

	//==============================================================================
	// 물체의 몸 반환. (이 클래스가 넣은 정적 몸)
	//==============================================================================
	/**
	 * @param { string } name - 물체의 이름.
	 * @returns { BodyId3D | null } 몸의 번호. (충돌이 없거나 뿌리기면 null)
	 */
	getBodyId(name) {
		const entry = this.#entryTable.get(name);
		return entry !== undefined ? entry.bodyId : null;
	}

	//==============================================================================
	// 넣은 몸의 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 몸의 수. (뿌리기는 심은 칸마다 하나)
	 */
	getBodyCount() {
		return this.#entryTable.size;
	}

	//==============================================================================
	// 넣은 모양의 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 모양의 수. (심은 것은 하나마다 하나)
	 */
	getShapeCount() {
		return this.#shapeTable.size;
	}

	//==============================================================================
	// 넣은 몸을 모두 빼기. (씬과 세계는 그대로다)
	//==============================================================================
	/**
	 * @override
	 */
	destroy() {
		for (const [key, entry] of [...this.#entryTable]) {
			this.#removeEntry(key, entry);
		}
		this.#reader.releaseGeometries(new System.Set());
		super.destroy();
	}

	//==============================================================================
	// 모양의 임자 찾기.
	//==============================================================================
	#findOwner(shapeId) {
		const owner = shapeId !== null && shapeId !== undefined ? this.#shapeTable.get(shapeId.getIndex()) : undefined;
		return owner !== undefined && owner.shapeId.equals(shapeId) ? owner : null;
	}

	//==============================================================================
	// 무리 하나를 몸으로 넣기.
	//==============================================================================
	#addEntry(group, settingsKey, shapeList) {
		const bodyDefinition = new BodyDefinition3D();
		bodyDefinition.position = group.position;
		bodyDefinition.rotation = group.rotation;
		const bodyId = this.#world.createBody(bodyDefinition);
		const shapeDefinition = new ShapeDefinition3D();
		shapeDefinition.friction = group.settings.friction;
		shapeDefinition.restitution = group.settings.restitution;
		shapeDefinition.isSensor = group.settings.isSensor;
		shapeDefinition.filter.categoryBits = group.settings.categoryBits;
		shapeDefinition.filter.maskBits = group.settings.maskBits;
		shapeDefinition.filter.groupIndex = group.settings.groupIndex;
		const shapeIdList = [];
		for (const { geometry, instanceId } of shapeList) {
			const shapeId = this.#world.createShape(bodyId, shapeDefinition, geometry);
			if (shapeId === null) {
				continue;
			}
			shapeIdList.push(shapeId);
			this.#shapeTable.set(shapeId.getIndex(), { shapeId: shapeId, object: group.object, instanceId: instanceId });
		}
		this.#entryTable.set(group.key, { shapeKey: group.shapeKey, settingsKey: settingsKey, position: group.position, rotation: group.rotation, bodyId: bodyId, shapeIdList: shapeIdList, object: group.object });
	}

	//==============================================================================
	// 넣은 몸 하나 빼기.
	//==============================================================================
	#removeEntry(key, entry) {
		for (const shapeId of entry.shapeIdList) {
			const owner = this.#shapeTable.get(shapeId.getIndex());
			if (owner !== undefined && owner.shapeId.equals(shapeId)) {
				this.#shapeTable.delete(shapeId.getIndex());
			}
		}
		this.#world.destroyBody(entry.bodyId);
		this.#entryTable.delete(key);
	}
}
