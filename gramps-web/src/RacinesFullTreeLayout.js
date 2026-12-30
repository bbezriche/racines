/*
The layout of « Afficher tout »: every person of the tree on one page, once,
with all the links between them.

The other charts start from one person and leave out whoever is not in that
person's line. Here the page is made of parts: one for each set of people
linked to each other, the largest first, then the people without any link.

Each part is drawn in rows, one per generation, from the oldest at the top:

1. Partners share a row and stand side by side, as a « block ». A person
   married several times makes a longer block. When an uncle marries his
   niece, he comes down to her row. When that is impossible (a man who
   married a widow, then her daughter), the partners stay in their own rows
   and a line joins them.
2. The rows come from the network simplex method of Gansner et al. (« A
   Technique for Drawing Directed Graphs »), which makes the links between
   parents and children as short as possible in total.
3. The order in each row comes from sweeps that bring relatives together and
   cross as few lines as possible.
4. The positions bring parents over their children, by least squares: in
   each row, the best positions without overlap are found exactly (« pool
   adjacent violators »).
5. In large trees, brothers and sisters without partner or children are
   piled up under their parents, so the page is less wide.

Everything here is a pure function of the people and families: no DOM, so
that it can be tested, and the same tree always gives the same page.
*/

export const CARD_WIDTH = 200
export const CARD_HEIGHT = 72

// Space between two partners, between two blocks, and between two cards of
// a pile
const COUPLE_GAP = 30
const BLOCK_GAP = 26
const PILE_GAP = 10
// Room left of a pile for the line that links its cards
const PILE_INDENT = 18
// Room for a long line that goes through a row
const THREAD_WIDTH = 10
// Height between two rows, without and with the horizontal lines in it
const ROW_GAP = 46
const TRACK_HEIGHT = 9
// Depth of the line that joins two partners who are not side by side
const BRACKET_STEP = 9
// Lines that move sideways by less than this are straight
const STRAIGHT = 0.5
// Space between the parts of the page, and room for their titles
const PART_GAP = 170
const TITLE_HEIGHT = 90

// Largest row, in people, that is drawn without piles, and cards per pile
const WIDE_ROW = 16
const PILE_ROWS = 5

const SWEEPS = 24
const PLACEMENT_SWEEPS = 160

// --- The people and their links --------------------------------------------

// Reads the people and families of the API as numbered people and families
// that only name people who exist, each once
export function readTree({people = [], families = []} = {}) {
  const index = new Map(people.map((person, i) => [person.handle, i]))
  const idOf = handle => (index.has(handle) ? index.get(handle) : -1)
  const read = families.map(family => {
    const father = idOf(family.father)
    const mother = idOf(family.mother)
    const partners = [...new Set([father, mother])].filter(id => id >= 0)
    const seen = new Set(partners)
    const children = []
    for (const child of family.children ?? []) {
      const id = idOf(child.handle)
      if (id >= 0 && !seen.has(id)) {
        seen.add(id)
        children.push({id, birth: child.birth !== false})
      }
    }
    return {handle: family.handle, partners, children}
  })
  return {
    people,
    index,
    families: read.filter(f => f.partners.length + f.children.length > 1),
  }
}

function unionFind(n) {
  const parent = Int32Array.from({length: n}, (_, i) => i)
  const find = start => {
    let i = start
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  return {
    find,
    union: (a, b) => {
      parent[find(b)] = find(a)
    },
  }
}

// The sets of people linked to each other, as {people, families}, the
// largest first. People without any link are in sets of one.
export function treeParts(tree) {
  const sets = unionFind(tree.people.length)
  for (const {partners, children} of tree.families) {
    const [first, ...others] = [...partners, ...children.map(c => c.id)]
    others.forEach(id => sets.union(first, id))
  }
  const parts = new Map()
  const partOf = id => {
    const root = sets.find(id)
    if (!parts.has(root)) parts.set(root, {people: [], families: []})
    return parts.get(root)
  }
  tree.people.forEach((_, id) => partOf(id).people.push(id))
  for (const family of tree.families) {
    partOf(family.partners[0] ?? family.children[0].id).families.push(family)
  }
  return [...parts.values()].sort((a, b) => b.people.length - a.people.length)
}

// --- Rows ------------------------------------------------------------------

// Gives each of `n` nodes a row so that every edge {from, to} goes down by at
// least one row and the total length of the edges is the smallest possible.
// The edges have no cycle. Rows start from 0 in each connected set.
export function assignRows(n, edges) {
  const outs = Array.from({length: n}, () => [])
  const ins = Array.from({length: n}, () => [])
  edges.forEach((edge, i) => {
    outs[edge.from].push(i)
    ins[edge.to].push(i)
  })
  // Longest path from the top, as a start
  const row = new Int32Array(n)
  const waiting = ins.map(list => list.length)
  const queue = []
  for (let i = 0; i < n; i += 1) if (!waiting[i]) queue.push(i)
  for (let q = 0; q < queue.length; q += 1) {
    for (const e of outs[queue[q]]) {
      const {to} = edges[e]
      row[to] = Math.max(row[to], row[queue[q]] + 1)
      waiting[to] -= 1
      if (!waiting[to]) queue.push(to)
    }
  }
  const slack = e => row[edges[e].to] - row[edges[e].from] - 1

  // A spanning tree of edges without slack
  const inTree = new Uint8Array(edges.length)
  const done = new Uint8Array(n)
  const sets = []
  for (let start = 0; start < n; start += 1) {
    if (!done[start]) {
      const nodes = [start]
      done[start] = 1
      let grown = 0
      // Edges between the tree and the rest, found as the tree grows
      let border = []
      for (;;) {
        for (; grown < nodes.length; grown += 1) {
          for (const list of [outs[nodes[grown]], ins[nodes[grown]]]) {
            for (const e of list) {
              const {from, to} = edges[e]
              const other = from === nodes[grown] ? to : from
              if (!done[other]) {
                if (slack(e) === 0) {
                  done[other] = 1
                  inTree[e] = 1
                  nodes.push(other)
                } else {
                  border.push(e)
                }
              }
            }
          }
        }
        border = border.filter(e => done[edges[e].from] !== done[edges[e].to])
        if (!border.length) break
        const nearest = border.reduce((a, b) => (slack(b) < slack(a) ? b : a))
        const shift = done[edges[nearest].from]
          ? slack(nearest)
          : -slack(nearest)
        for (const i of nodes) row[i] += shift
        // Every border edge may have lost its slack: look at them again
        for (const e of border) {
          const {from, to} = edges[e]
          if (done[from] !== done[to] && slack(e) === 0) {
            const other = done[from] ? to : from
            done[other] = 1
            inTree[e] = 1
            nodes.push(other)
          }
        }
      }
      sets.push(nodes)
    }
  }

  for (const nodes of sets) {
    shortenEdges(nodes, edges, {outs, ins, row, inTree, slack})
    const top = nodes.reduce((min, i) => Math.min(min, row[i]), Infinity)
    for (const i of nodes) row[i] -= top
  }
  return row
}

// The network simplex method on one connected set of nodes. Moving a whole
// branch of the spanning tree up or down shortens the edges in total as long
// as an edge of the tree has a negative « cut value ».
function shortenEdges(nodes, edges, {outs, ins, row, inTree, slack}) {
  if (nodes.length < 3) return
  const above = new Map()
  const order = []
  const last = new Map()
  const first = new Map()
  const pull = new Map()
  const root = nodes[0]

  // The branches: `order` lists the nodes so that a branch is contiguous
  const build = () => {
    order.length = 0
    above.clear()
    const stack = [root]
    above.set(root, -1)
    while (stack.length) {
      const i = stack.pop()
      first.set(i, order.length)
      order.push(i)
      for (const list of [outs[i], ins[i]]) {
        for (const e of list) {
          if (inTree[e] && above.get(i) !== e) {
            const other = edges[e].from === i ? edges[e].to : edges[e].from
            above.set(other, e)
            stack.push(other)
          }
        }
      }
    }
    for (let k = order.length - 1; k >= 0; k -= 1) {
      const i = order[k]
      last.set(i, Math.max(last.get(i) ?? 0, k))
      pull.set(i, (pull.get(i) ?? 0) + outs[i].length - ins[i].length)
      const e = above.get(i)
      if (e >= 0) {
        const parent = edges[e].from === i ? edges[e].to : edges[e].from
        last.set(parent, Math.max(last.get(parent) ?? 0, last.get(i)))
        pull.set(parent, (pull.get(parent) ?? 0) + pull.get(i))
      }
    }
  }

  const limit = 4 * nodes.length + 100
  for (let turn = 0; turn < limit; turn += 1) {
    last.clear()
    pull.clear()
    build()
    let best = -1
    let bestCut = 0
    for (const i of order) {
      const e = above.get(i)
      if (e >= 0) {
        const cut = edges[e].from === i ? pull.get(i) : -pull.get(i)
        if (cut < bestCut) {
          bestCut = cut
          best = i
        }
      }
    }
    if (best < 0) return
    const leaving = above.get(best)
    const up = edges[leaving].from === best
    const start = first.get(best)
    const end = last.get(best)
    const inBranch = i => first.get(i) >= start && first.get(i) <= end
    let entering = -1
    let room = Infinity
    for (let k = start; k <= end; k += 1) {
      for (const e of up ? ins[order[k]] : outs[order[k]]) {
        const other = up ? edges[e].from : edges[e].to
        if (!inBranch(other) && slack(e) < room) {
          room = slack(e)
          entering = e
        }
      }
    }
    if (entering < 0) return
    for (let k = start; k <= end; k += 1) row[order[k]] += up ? -room : room
    inTree[leaving] = 0
    inTree[entering] = 1
  }
}

// Puts partners in the same group, unless a chain of parents and children
// already goes from one to the other: they cannot be in the same row. Returns
// the group of each person, the links between groups and the links that are
// impossible (a person who would be their own ancestor).
function groupPartners(part, local) {
  const n = part.people.length
  const sets = unionFind(n)
  const down = Array.from({length: n}, () => [])
  const members = Array.from({length: n}, (_, i) => [i])

  // Whether a chain of children goes from group `a` to group `b`
  const seen = new Int32Array(n)
  let turn = 0
  const reaches = (a, b) => {
    turn += 1
    const goal = sets.find(b)
    const stack = [sets.find(a)]
    seen[stack[0]] = turn
    while (stack.length) {
      const group = stack.pop()
      for (const member of members[group]) {
        for (const child of down[member]) {
          const next = sets.find(child)
          if (next === goal) return true
          if (seen[next] !== turn) {
            seen[next] = turn
            stack.push(next)
          }
        }
      }
    }
    return false
  }

  const impossible = new Set()
  for (const family of part.families) {
    for (const child of family.children) {
      const c = local.get(child.id)
      if (
        family.partners.some(p => {
          const from = local.get(p)
          return down[c].length > 0 && reaches(c, from)
        })
      ) {
        impossible.add(child)
      } else {
        family.partners.forEach(p => down[local.get(p)].push(c))
      }
    }
  }
  const apart = new Set()
  for (const family of part.families) {
    if (family.partners.length === 2) {
      const [a, b] = family.partners.map(p => local.get(p))
      const [ga, gb] = [sets.find(a), sets.find(b)]
      if (ga !== gb) {
        if (reaches(ga, gb) || reaches(gb, ga)) {
          apart.add(family)
        } else {
          sets.union(ga, gb)
          members[ga] = [...members[ga], ...members[gb]]
        }
      }
    }
  }
  return {groupOf: i => sets.find(i), members, apart, impossible}
}

// The order of the partners of one block: the person with the most partners
// in the middle, their first partner on the left and the others on the right.
// In a couple, the father is on the left.
export function orderPartners(ids, couples) {
  const partners = new Map(ids.map(id => [id, []]))
  for (const [a, b] of couples) {
    partners.get(a).push(b)
    partners.get(b).push(a)
  }
  const hub = ids.reduce((best, id) =>
    partners.get(id).length > partners.get(best).length ? id : best
  )
  const placed = new Set([hub])
  const left = []
  const right = []
  const follow = (id, side) => {
    for (const partner of partners.get(id)) {
      if (!placed.has(partner)) {
        placed.add(partner)
        side.push(partner)
        follow(partner, side)
      }
    }
  }
  const [firstPartner, ...others] = partners.get(hub)
  if (firstPartner !== undefined) {
    const hubIsFather = !others.length && couples[0][0] === hub
    placed.add(firstPartner)
    const side = hubIsFather ? right : left
    side.push(firstPartner)
    follow(firstPartner, side)
  }
  follow(hub, right)
  return [...left.reverse(), hub, ...right]
}

// --- One part of the page --------------------------------------------------

// A block is what stands in a row as a whole: partners, a pile of brothers
// and sisters, or a « thread », a long line that goes through the row. Its
// ports are the points where lines arrive or leave, at `dx` from its left
// side.
function newBlock(row, width, height = CARD_HEIGHT) {
  return {row, width, height, cards: [], ports: [], up: [], down: [], x: 0}
}

function newPort(block, dx) {
  const port = {block, dx}
  block.ports.push(port)
  return port
}

const portX = port => port.block.x + port.dx

function link(from, to) {
  const edge = {from, to}
  from.block.down.push(edge)
  to.block.up.push(edge)
}

function flip(block) {
  for (const item of block.ports) item.dx = block.width - item.dx
  for (const card of block.cards) card.dx = block.width - card.dx - CARD_WIDTH
  block.cards.reverse()
}

// Builds the blocks of a part and the links between them
function buildBlocks(part, pileRows) {
  const local = new Map(part.people.map((id, i) => [id, i]))
  const parentCount = new Int32Array(part.people.length)
  const hasFamily = new Uint8Array(part.people.length)
  for (const {partners, children} of part.families) {
    partners.forEach(p => {
      hasFamily[local.get(p)] = 1
    })
    children.forEach(c => {
      parentCount[local.get(c.id)] += 1
    })
  }
  const {groupOf, members, apart, impossible} = groupPartners(part, local)

  // Piles: the brothers and sisters who have no family of their own
  const pileOf = new Map()
  const piles = []
  if (pileRows > 1) {
    for (const family of part.families) {
      const alone = family.children.filter(c => {
        const i = local.get(c.id)
        return (
          !hasFamily[i] && parentCount[i] === 1 && c.birth && !impossible.has(c)
        )
      })
      // Piles of the same height, rather than a full one and a rest
      const count = Math.ceil(alone.length / pileRows)
      const size = Math.ceil(alone.length / count)
      if (alone.length > 1) {
        for (let k = 0; k < alone.length; k += size) {
          const pile = alone.slice(k, k + size).map(c => c.id)
          if (pile.length > 1) {
            piles.push(pile)
            pile.forEach(id => pileOf.set(id, pile))
          }
        }
      }
    }
  }

  // Numbered nodes: groups of partners, then piles
  const nodeOf = new Map()
  const nodes = []
  const node = key => {
    if (!nodeOf.has(key)) {
      nodeOf.set(key, nodes.length)
      nodes.push(key)
    }
    return nodeOf.get(key)
  }
  const nodeOfPerson = id => node(pileOf.get(id) ?? groupOf(local.get(id)))
  part.people.forEach(nodeOfPerson)
  const nodeEdges = []
  for (const family of part.families) {
    const from = [...new Set(family.partners.map(nodeOfPerson))]
    const to = new Set(
      family.children
        .filter(c => !impossible.has(c))
        .map(c => nodeOfPerson(c.id))
    )
    if (from.length === 0) {
      // Brothers and sisters of unknown parents: a point stands for them
      from.push(node(family))
    }
    for (const a of from) {
      for (const b of to) if (a !== b) nodeEdges.push({from: a, to: b})
    }
  }
  const rows = assignRows(nodes.length, nodeEdges)

  const cards = new Map()
  const families = []
  const blocks = nodes.map((key, i) => {
    if (Array.isArray(key)) {
      const block = newBlock(
        rows[i],
        PILE_INDENT + CARD_WIDTH,
        key.length * (CARD_HEIGHT + PILE_GAP) - PILE_GAP
      )
      block.pile = true
      block.entry = newPort(block, PILE_INDENT / 2 - 3)
      key.forEach((id, k) => {
        const card = {
          id,
          block,
          dx: PILE_INDENT,
          dy: k * (CARD_HEIGHT + PILE_GAP),
          entry: block.entry,
        }
        block.cards.push(card)
        cards.set(id, card)
      })
      return block
    }
    if (typeof key === 'object') {
      const block = newBlock(rows[i], 24)
      block.unknown = key
      return block
    }
    const ids = members[key].map(m => part.people[m]).sort((a, b) => a - b)
    const couples = part.families
      .filter(
        f =>
          f.partners.length === 2 &&
          !apart.has(f) &&
          groupOf(local.get(f.partners[0])) === key
      )
      .map(f => f.partners)
    const order = ids.length > 1 ? orderPartners(ids, couples) : ids
    const block = newBlock(
      rows[i],
      order.length * (CARD_WIDTH + COUPLE_GAP) - COUPLE_GAP
    )
    order.forEach((id, k) => {
      const card = {id, block, dx: k * (CARD_WIDTH + COUPLE_GAP), dy: 0}
      card.entry = newPort(block, card.dx + CARD_WIDTH / 2)
      block.cards.push(card)
      cards.set(id, card)
    })
    return block
  })

  // Where the line of each family starts
  const brackets = new Map()
  part.families.forEach((family, number) => {
    const item = {family, number, impossible: [], targets: []}
    const [a, b] = family.partners.map(p => cards.get(p))
    if (!a) {
      const block = blocks[nodeOf.get(family)]
      item.kind = 'unknown'
      item.source = newPort(block, block.width / 2)
    } else if (!b) {
      item.kind = 'single'
      item.source = newPort(a.block, a.dx + CARD_WIDTH / 2)
    } else if (a.block !== b.block) {
      // The partner of the lower row carries the children, and a line comes
      // from the other one
      const [upper, lower] = a.block.row <= b.block.row ? [a, b] : [b, a]
      item.kind = 'apart'
      item.source = newPort(lower.block, lower.dx + CARD_WIDTH / 2 + 24)
      item.upper = upper
      item.lower = lower
    } else {
      const order = a.block.cards
      const [i, j] = [order.indexOf(a), order.indexOf(b)].sort((p, q) => p - q)
      if (j - i === 1) {
        item.kind = 'couple'
        item.source = newPort(
          a.block,
          order[i].dx + CARD_WIDTH + COUPLE_GAP / 2
        )
      } else {
        // The one with the most partners is where the line comes from
        const count = card =>
          part.families.filter(f => f.partners.includes(card.id)).length
        const [inner, outer] =
          count(order[i]) >= count(order[j])
            ? [order[i], order[j]]
            : [order[j], order[i]]
        const level = (brackets.get(a.block) ?? 0) + 1
        brackets.set(a.block, level)
        item.kind = 'bracket'
        item.level = level
        item.inner = newPort(
          a.block,
          inner.dx +
            CARD_WIDTH / 2 +
            Math.sign(outer.dx - inner.dx) * Math.min(level * 10, 80)
        )
        item.source = newPort(a.block, outer.dx + CARD_WIDTH / 2)
        a.block.height = CARD_HEIGHT + level * BRACKET_STEP + 4
      }
    }
    for (const child of family.children) {
      const card = cards.get(child.id)
      if (impossible.has(child) || card.block.row <= item.source.block.row) {
        item.impossible.push({child, card})
      } else {
        item.targets.push({child, card})
      }
    }
    families.push(item)
  })
  return {blocks, cards, families}
}

// Adds the threads of the links that go down by more than one row. A family
// has one thread for all its children in lower rows.
function addThreads(blocks, families) {
  const all = [...blocks]
  const connect = (source, targets) => {
    const top = source.block.row
    const bottom = Math.max(...targets.map(port => port.block.row))
    const chain = [source]
    for (let row = top + 1; row <= bottom; row += 1) {
      const here = new Set(targets.filter(port => port.block.row === row))
      for (const port of here) link(chain[chain.length - 1], port)
      if (row < bottom) {
        const block = newBlock(row, THREAD_WIDTH, 0)
        block.thread = true
        const port = newPort(block, THREAD_WIDTH / 2)
        link(chain[chain.length - 1], port)
        chain.push(port)
        all.push(block)
      }
    }
    return chain
  }
  for (const item of families) {
    if (item.targets.length) {
      item.chain = connect(
        item.source,
        item.targets.map(t => t.card.entry)
      )
    }
    if (item.kind === 'apart' && item.upper.block.row < item.lower.block.row) {
      item.upperSource = newPort(
        item.upper.block,
        item.upper.dx + CARD_WIDTH / 2 - 24
      )
      item.lowerEntry = newPort(
        item.lower.block,
        item.lower.dx + CARD_WIDTH / 2 + 24
      )
      item.upperChain = connect(item.upperSource, [item.lowerEntry])
    }
  }
  return all
}

// --- Order and positions ---------------------------------------------------

const gapBetween = (a, b) => (a.thread && b.thread ? 4 : BLOCK_GAP)

// Puts the blocks of a row, in their order, as near as possible to where they
// want to be without overlap: the exact least squares solution
export function placeRow(row, wanted, weights) {
  // Without the widths, the blocks only have to be in increasing order
  const offsets = []
  let offset = 0
  row.forEach((block, i) => {
    if (i > 0) offset += row[i - 1].width + gapBetween(row[i - 1], block)
    offsets.push(offset)
  })
  const pools = []
  row.forEach((block, i) => {
    let pool = {
      sum: (wanted[i] - offsets[i]) * weights[i],
      weight: weights[i],
      count: 1,
    }
    while (
      pools.length &&
      pools[pools.length - 1].sum / pools[pools.length - 1].weight >=
        pool.sum / pool.weight
    ) {
      const before = pools.pop()
      pool = {
        sum: pool.sum + before.sum,
        weight: pool.weight + before.weight,
        count: pool.count + before.count,
      }
    }
    pools.push(pool)
  })
  let i = 0
  let moved = 0
  for (const pool of pools) {
    const start = pool.sum / pool.weight
    for (let k = 0; k < pool.count; k += 1, i += 1) {
      const x = start + offsets[i]
      moved = Math.max(moved, Math.abs(x - row[i].x))
      row[i].x = x
    }
  }
  return moved
}

// The mean position a block wants, from its links up, down or both. A link to
// a thread counts more, so that long lines are straight.
function wish(block, {up, down}) {
  let sum = 0
  let weight = 0
  const add = (mine, other) => {
    const w = (block.thread ? 2 : 1) * (other.block.thread ? 2 : 1)
    sum += (portX(other) - mine.dx) * w
    weight += w
  }
  if (up) for (const e of block.up) add(e.to, e.from)
  if (down) {
    // Many children do not count more than one parent
    for (const e of block.down) add(e.from, e.to)
  }
  return weight ? {x: sum / weight, weight} : null
}

function countCrossings(upperRow) {
  const edges = []
  for (const block of upperRow) {
    for (const e of block.down) edges.push([portX(e.from), portX(e.to)])
  }
  edges.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const ends = [...new Set(edges.map(e => e[1]))].sort((a, b) => a - b)
  const rank = new Map(ends.map((x, i) => [x, i + 1]))
  // Pairs in the wrong order, with a Fenwick tree
  const tree = new Int32Array(ends.length + 1)
  let count = 0
  edges.forEach(([, end], seen) => {
    let i = rank.get(end)
    let before = 0
    for (let k = i; k > 0; k -= k & -k) before += tree[k]
    count += seen - before
    for (; i <= ends.length; i += i & -i) tree[i] += 1
  })
  return count
}

const totalCrossings = rows =>
  rows.reduce((sum, row) => sum + countCrossings(row), 0)

// Turns a block of partners round when their parents are the other way round
function turnTowardsParents(block) {
  if (block.cards.length < 2 || block.pile || block.up.length < 2) return
  const mean = block.up.reduce((s, e) => s + portX(e.from), 0) / block.up.length
  const middle = block.up.reduce((s, e) => s + e.to.dx, 0) / block.up.length
  const agree = block.up.reduce(
    (s, e) => s + (portX(e.from) - mean) * (e.to.dx - middle),
    0
  )
  if (agree < -1) flip(block)
}

// Starts with each family together: goes down from the first ancestor to the
// children, and up to the parents of the partners on the way
function firstOrder(rows, blocks) {
  const seen = new Set()
  const ordered = rows.map(() => [])
  const visit = start => {
    const stack = [start]
    while (stack.length) {
      const block = stack.pop()
      if (!seen.has(block)) {
        seen.add(block)
        ordered[block.row].push(block)
        const next = [
          ...block.up.map(e => e.from.block),
          ...block.down.map(e => e.to.block),
        ]
        for (let i = next.length - 1; i >= 0; i -= 1) {
          if (!seen.has(next[i])) stack.push(next[i])
        }
      }
    }
  }
  blocks
    .filter(block => !block.up.length)
    .sort((a, b) => a.row - b.row)
    .forEach(visit)
  blocks.forEach(visit)
  return ordered
}

// Swaps neighbours as long as that uncrosses lines
function swapNeighbours(rows) {
  const crossings = (a, b, side) => {
    let n = 0
    for (const e of a[side]) {
      for (const f of b[side]) {
        const [x, y] =
          side === 'up'
            ? [portX(e.from), portX(f.from)]
            : [portX(e.to), portX(f.to)]
        if (x > y) n += 1
      }
    }
    return n
  }
  let better = false
  for (const row of rows) {
    for (let i = 0; i + 1 < row.length; i += 1) {
      const [a, b] = [row[i], row[i + 1]]
      const now = crossings(a, b, 'up') + crossings(a, b, 'down')
      if (now > 0) {
        const swapped = crossings(b, a, 'up') + crossings(b, a, 'down')
        if (swapped < now) {
          const start = a.x
          b.x = start
          a.x = start + b.width + gapBetween(b, a)
          row[i] = b
          row[i + 1] = a
          better = true
        }
      }
    }
  }
  return better
}

function orderRows(blocks) {
  const count = blocks.reduce((max, b) => Math.max(max, b.row), 0) + 1
  const rows = firstOrder(
    Array.from({length: count}, () => []),
    blocks
  )
  const settle = (row, side) => {
    const wishes = row.map(block => wish(block, side))
    const wanted = row.map((block, i) => wishes[i]?.x ?? block.x)
    const weights = row.map((_, i) => wishes[i]?.weight ?? 0.1)
    placeRow(row, wanted, weights)
  }
  for (const row of rows) {
    let x = 0
    for (const block of row) {
      block.x = x
      x += block.width + BLOCK_GAP
    }
  }
  const sortBy = (row, side) => {
    const middles = new Map(
      row.map(block => [
        block,
        (wish(block, side)?.x ?? block.x) + block.width / 2,
      ])
    )
    row.sort((a, b) => middles.get(a) - middles.get(b))
  }
  const save = () => ({
    crossings: totalCrossings(rows),
    rows: rows.map(row => [...row]),
    turned: new Map(blocks.map(b => [b, b.cards[0]?.id])),
    xs: new Map(blocks.map(b => [b, b.x])),
  })
  let best = save()
  for (let turn = 0; turn < SWEEPS && best.crossings > 0; turn += 1) {
    if (turn % 2 === 0) {
      for (let r = 1; r < count; r += 1) {
        rows[r].forEach(turnTowardsParents)
        sortBy(rows[r], {up: true})
        settle(rows[r], {up: true})
      }
    } else {
      for (let r = count - 2; r >= 0; r -= 1) {
        sortBy(rows[r], {down: true})
        settle(rows[r], {down: true})
      }
    }
    for (let k = 0; k < 4 && swapNeighbours(rows); k += 1);
    for (const row of rows) settle(row, {up: true, down: true})
    const now = save()
    if (now.crossings < best.crossings) best = now
  }
  for (const block of blocks) {
    if (block.cards[0]?.id !== best.turned.get(block)) flip(block)
    block.x = best.xs.get(block)
  }
  return best.rows
}

function placeBlocks(rows) {
  for (let turn = 0; turn < PLACEMENT_SWEEPS; turn += 1) {
    let moved = 0
    const visit = turn % 2 ? [...rows].reverse() : rows
    for (const row of visit) {
      const wishes = row.map(block => wish(block, {up: true, down: true}))
      moved = Math.max(
        moved,
        placeRow(
          row,
          row.map((block, i) => wishes[i]?.x ?? block.x),
          row.map((_, i) => wishes[i]?.weight ?? 0.1)
        )
      )
    }
    if (moved < 0.5) break
  }
  let left = Infinity
  for (const row of rows) for (const b of row) left = Math.min(left, b.x)
  for (const row of rows) for (const b of row) b.x = Math.round(b.x - left)
}

// --- Lines -----------------------------------------------------------------

// Gives each horizontal line between two rows its own height, so that the
// lines of two families never lie on each other. Lines are {from, to} in x.
export function assignTracks(lines) {
  const ends = []
  const sorted = [...lines].sort((a, b) => a.from - b.from || a.to - b.to)
  for (const line of sorted) {
    let track = ends.findIndex(end => end + 12 <= line.from)
    if (track < 0) track = ends.length
    ends[track] = line.to
    line.track = track
  }
  return ends.length
}

function drawLines(rows, families) {
  // The horizontal lines below each row: one per family and thread
  const lines = rows.map(() => [])
  const addLine = (row, port, targets) => {
    const xs = [portX(port), ...targets.map(portX)]
    const line = {from: Math.min(...xs), to: Math.max(...xs), track: -1}
    if (line.to - line.from > STRAIGHT) lines[row].push(line)
    return line
  }
  for (const item of families) {
    const steps = (chain, targets) =>
      chain.map((port, k) => {
        const {row} = port.block
        const here = targets.filter(t => t.block.row === row + 1)
        const next = chain[k + 1]
        return addLine(row, port, next ? [...here, next] : here)
      })
    if (item.chain) {
      item.steps = steps(
        item.chain,
        item.targets.map(t => t.card.entry)
      )
    }
    if (item.upperChain) {
      item.upperSteps = steps(item.upperChain, [item.lowerEntry])
    }
  }
  const tops = []
  const bottoms = []
  let y = 0
  rows.forEach((row, r) => {
    tops.push(y)
    y += row.reduce((max, b) => Math.max(max, b.height), CARD_HEIGHT)
    bottoms.push(y)
    const tracks = assignTracks(lines[r])
    lines[r].forEach(line => {
      line.y = y + ROW_GAP / 2 + line.track * TRACK_HEIGHT
    })
    y += ROW_GAP + Math.max(0, tracks - 1) * TRACK_HEIGHT
  })

  const links = []
  // The points from the start of a chain down to the row of `port`
  const follow = (chain, steps, startY, port, endY) => {
    const points = [portX(chain[0]), startY]
    for (let k = 0; k < chain.length; k += 1) {
      const last = chain[k].block.row + 1 === port.block.row
      const next = portX(last ? port : chain[k + 1])
      const x = portX(chain[k])
      if (Math.abs(next - x) > STRAIGHT) {
        points.push(x, steps[k].y, next, steps[k].y)
      }
      if (last) break
    }
    points.push(portX(port), endY)
    return points
  }
  for (const item of families) {
    const {family, number, source, kind} = item
    const top = tops[source.block.row]
    const color = number
    let startY = top + CARD_HEIGHT
    if (kind === 'couple') {
      startY = top + CARD_HEIGHT / 2
      const x = portX(source)
      const half = COUPLE_GAP / 2
      links.push({
        kind: 'partners',
        color,
        people: family.partners,
        points: [x - half, startY, x + half, startY],
      })
    } else if (kind === 'bracket') {
      const from = top + CARD_HEIGHT
      const depth = from + item.level * BRACKET_STEP
      const [x1, x2] = [portX(item.inner), portX(source)]
      links.push({
        kind: 'partners',
        color,
        people: family.partners,
        points: [x1, from, x1, depth, x2, depth, x2, from],
      })
      startY = depth
    } else if (kind === 'unknown') {
      startY = top + CARD_HEIGHT / 2
    } else if (item.upperChain) {
      links.push({
        kind: 'partners',
        apart: true,
        color,
        people: family.partners,
        points: follow(
          item.upperChain,
          item.upperSteps,
          tops[item.upper.block.row] + CARD_HEIGHT,
          item.lowerEntry,
          tops[item.lower.block.row]
        ),
      })
    }
    for (const {child, card} of item.targets) {
      const childTop = tops[card.block.row] + card.dy
      const points = follow(
        item.chain,
        item.steps,
        startY,
        card.entry,
        card.block.pile ? childTop + CARD_HEIGHT / 2 : childTop
      )
      if (card.block.pile) {
        points.push(card.block.x + card.dx, childTop + CARD_HEIGHT / 2)
      }
      links.push({
        kind: 'child',
        color,
        people: family.partners,
        child: child.id,
        adopted: !child.birth,
        points,
      })
    }
    for (const {child, card} of item.impossible) {
      links.push({
        kind: 'child',
        color,
        people: family.partners,
        child: child.id,
        adopted: true,
        points: [
          portX(source),
          startY,
          card.block.x + card.dx + CARD_WIDTH / 2,
          tops[card.block.row] + card.dy,
        ],
      })
    }
  }
  return {links, tops, height: bottoms[bottoms.length - 1]}
}

function layoutPart(part, pileRows) {
  const {blocks, families} = buildBlocks(part, pileRows)
  const all = addThreads(blocks, families)
  const rows = orderRows(all)
  placeBlocks(rows)
  const {links, tops, height} = drawLines(rows, families)
  const cards = []
  let width = 0
  for (const block of blocks) {
    for (const card of block.cards) {
      cards.push({
        id: card.id,
        x: block.x + card.dx,
        y: tops[block.row] + card.dy,
        row: block.row,
      })
      width = Math.max(width, block.x + card.dx + CARD_WIDTH)
    }
  }
  for (const {points} of links) {
    for (let i = 0; i < points.length; i += 2)
      width = Math.max(width, points[i])
  }
  return {cards, links, width, height}
}

// The largest number of people in a row, if nobody is in a pile
function widestRow(layout) {
  const counts = new Map()
  for (const {row} of layout.cards) counts.set(row, (counts.get(row) ?? 0) + 1)
  return Math.max(0, ...counts.values())
}

// Small families look as people draw them, with brothers and sisters side by
// side. Large ones are laid out again with piles.
function layoutFamily(part) {
  if (part.people.length <= 400) {
    const plain = layoutPart(part, 1)
    if (widestRow(plain) <= WIDE_ROW) return plain
  }
  return layoutPart(part, PILE_ROWS)
}

// --- The page --------------------------------------------------------------

// Lays out the whole tree. Returns the `width` and `height` of the page, the
// `cards` ({id, x, y}, the top left corner of each person's card), the
// `links` ({kind, color, people, child, points}, as x and y one after the
// other) and the `titles` of the parts ({kind, count, x, y}).
export function layoutFullTree(tree) {
  const parts = treeParts(tree)
  const linked = parts.filter(part => part.people.length > 1)
  const alone = parts.filter(part => part.people.length === 1)
  const cards = []
  const links = []
  const titles = []
  const laidOut = linked.map(layoutFamily)
  const [main, ...others] = laidOut

  const put = (layout, dx, dy, part) => {
    for (const card of layout.cards) {
      cards.push({id: card.id, x: card.x + dx, y: card.y + dy, part})
    }
    for (const item of layout.links) {
      links.push({
        ...item,
        points: item.points.map((v, i) => v + (i % 2 ? dy : dx)),
      })
    }
  }

  // The other parts go below the main one, side by side in shelves about as
  // wide as it is, on a page that is wider than high like a screen
  const area = laidOut.reduce(
    (sum, l) => sum + (l.width + PART_GAP) * (l.height + PART_GAP),
    0
  )
  const pageWidth = Math.max(main?.width ?? 0, Math.sqrt(area * 1.8), 1400)
  let y = 0
  let width = 0
  if (main) {
    put(main, 0, 0, 0)
    y = main.height
    width = main.width
  }
  if (others.length) {
    y += PART_GAP
    titles.push({
      kind: 'others',
      count: others.reduce((sum, l) => sum + l.cards.length, 0),
      x: 0,
      y,
    })
    y += TITLE_HEIGHT
    const shelves = others
      .map((layout, i) => ({layout, part: i + 1}))
      .sort((a, b) => b.layout.height - a.layout.height)
    let x = 0
    let shelf = 0
    for (const {layout, part} of shelves) {
      if (x > 0 && x + layout.width > pageWidth) {
        y += shelf + PART_GAP / 2
        x = 0
        shelf = 0
      }
      put(layout, x, y, part)
      width = Math.max(width, x + layout.width)
      x += layout.width + PART_GAP / 2
      shelf = Math.max(shelf, layout.height)
    }
    y += shelf
  }
  if (alone.length) {
    if (laidOut.length) y += PART_GAP
    titles.push({kind: 'alone', count: alone.length, x: 0, y})
    y += TITLE_HEIGHT
    const step = CARD_WIDTH + BLOCK_GAP
    const rowStep = CARD_HEIGHT + PILE_GAP * 2
    const square = Math.ceil(Math.sqrt((alone.length * 1.8 * rowStep) / step))
    const columns = Math.min(
      alone.length,
      laidOut.length
        ? Math.max(1, Math.floor((pageWidth + BLOCK_GAP) / step))
        : Math.max(4, square)
    )
    alone.forEach((part, i) => {
      cards.push({
        id: part.people[0],
        x: (i % columns) * step,
        y: y + Math.floor(i / columns) * rowStep,
        part: -1,
      })
    })
    width = Math.max(width, columns * step - BLOCK_GAP)
    y += Math.ceil(alone.length / columns) * rowStep - PILE_GAP * 2
  }
  return {
    width,
    height: y,
    cards,
    links,
    titles,
    parts: linked.length,
    alone: alone.length,
    generations: countGenerations(tree),
  }
}

// The number of generations of the longest line from an ancestor down to a
// descendant. The page can have a few more rows, because partners share one.
export function countGenerations(tree) {
  const down = tree.people.map(() => [])
  const waiting = new Int32Array(tree.people.length)
  for (const {partners, children} of tree.families) {
    for (const parent of partners) {
      for (const {id} of children) {
        down[parent].push(id)
        waiting[id] += 1
      }
    }
  }
  const depth = new Int32Array(tree.people.length).fill(1)
  const queue = []
  waiting.forEach((n, id) => n || queue.push(id))
  for (const id of queue) {
    for (const child of down[id]) {
      depth[child] = Math.max(depth[child], depth[id] + 1)
      waiting[child] -= 1
      if (!waiting[child]) queue.push(child)
    }
  }
  return depth.reduce((max, n) => Math.max(max, n), 0)
}

// --- Relatives -------------------------------------------------------------

// The close relatives of a person, as numbers of people
export function closeRelatives(tree, id) {
  const parents = []
  const partners = []
  const children = []
  for (const family of tree.families) {
    if (family.children.some(c => c.id === id)) parents.push(...family.partners)
    if (family.partners.includes(id)) {
      partners.push(...family.partners.filter(p => p !== id))
      children.push(...family.children.map(c => c.id))
    }
  }
  const once = list => [...new Set(list)]
  return {
    parents: once(parents),
    partners: once(partners),
    children: once(children),
  }
}

// The ancestors and the descendants of a person, with the person in both and
// the person's own partners apart
export function bloodline(tree, id) {
  const walk = next => {
    const found = new Set([id])
    for (const person of found) next(person).forEach(p => found.add(p))
    return found
  }
  const up = new Map()
  const down = new Map()
  const push = (map, key, values) => {
    if (!map.has(key)) map.set(key, [])
    map.get(key).push(...values)
  }
  for (const family of tree.families) {
    for (const child of family.children) push(up, child.id, family.partners)
    for (const partner of family.partners) {
      push(
        down,
        partner,
        family.children.map(c => c.id)
      )
    }
  }
  return {
    ancestors: walk(p => up.get(p) ?? []),
    descendants: walk(p => down.get(p) ?? []),
    partners: new Set(closeRelatives(tree, id).partners),
  }
}
