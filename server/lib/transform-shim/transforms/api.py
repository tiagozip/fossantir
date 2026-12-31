import csv
import datetime
import importlib.util
import json
import os
import sys
import types


class Column:
    def __init__(self, fn, name, agg=None, deps=None, rank=None, explode=False):
        self.fn = fn
        self.name = name
        self.agg = agg
        self.deps = deps or []
        self.rank = rank
        self.explode = explode

    def alias(self, name):
        return Column(self.fn, name, self.agg, self.deps, self.rank, self.explode)

    def over(self, window):
        if self.rank is None and self.agg is None:
            raise ValueError(f"{self.name} is not a window or aggregate function")
        key = ("__window__", id(self), id(window))
        return Column(lambda r: r[key], self.name, deps=[(key, self, window)])

    def getField(self, name):
        return Column(lambda r: _field(self.fn(r), name), f"{self.name}.{name}", deps=self.deps)

    def getItem(self, key):
        return Column(lambda r: _field(self.fn(r), key), f"{self.name}[{key}]", deps=self.deps)

    def __getitem__(self, key):
        return self.getItem(key)

    def cast(self, kind):
        casts = {
            "int": int,
            "integer": int,
            "long": int,
            "bigint": int,
            "short": int,
            "double": float,
            "float": float,
            "string": str,
            "boolean": lambda v: v if isinstance(v, bool) else str(v).lower() == "true",
        }
        convert = casts.get(str(getattr(kind, "simpleString", lambda: kind)()).lower(), lambda v: v)
        return Column(lambda r: None if self.fn(r) is None else convert(self.fn(r)), self.name, deps=self.deps)

    def isNull(self):
        return Column(lambda r: self.fn(r) is None, self.name, deps=self.deps)

    def isNotNull(self):
        return Column(lambda r: self.fn(r) is not None, self.name, deps=self.deps)

    def isin(self, *values):
        pool = values[0] if len(values) == 1 and isinstance(values[0], (list, tuple, set)) else values
        return Column(lambda r: self.fn(r) in pool, self.name, deps=self.deps)

    def contains(self, other):
        return _binary(self, other, lambda a, b: b in a)

    def startswith(self, other):
        return _binary(self, other, lambda a, b: a.startswith(b))

    def endswith(self, other):
        return _binary(self, other, lambda a, b: a.endswith(b))

    def asc(self):
        return (self, False)

    def desc(self):
        return (self, True)

    def __invert__(self):
        return Column(lambda r: None if self.fn(r) is None else not self.fn(r), self.name, deps=self.deps)

    def __neg__(self):
        return Column(lambda r: None if self.fn(r) is None else -self.fn(r), self.name, deps=self.deps)

    def __bool__(self):
        raise ValueError("cannot convert a Column to bool, use & | ~ instead of and or not")

    __hash__ = object.__hash__


def _lit(value):
    return value if isinstance(value, Column) else Column(lambda r: value, str(value))


def _binary(left, right, fn):
    a = _lit(left)
    b = _lit(right)

    def evaluate(row):
        x = a.fn(row)
        y = b.fn(row)
        return None if x is None or y is None else fn(x, y)

    return Column(evaluate, a.name, deps=a.deps + b.deps)


def _install_operators():
    table = {
        "add": lambda a, b: a + b,
        "sub": lambda a, b: a - b,
        "mul": lambda a, b: a * b,
        "truediv": lambda a, b: a / b if b != 0 else None,
        "mod": lambda a, b: a % b,
        "pow": lambda a, b: a**b,
        "eq": lambda a, b: a == b,
        "ne": lambda a, b: a != b,
        "lt": lambda a, b: a < b,
        "le": lambda a, b: a <= b,
        "gt": lambda a, b: a > b,
        "ge": lambda a, b: a >= b,
        "and": lambda a, b: bool(a) and bool(b),
        "or": lambda a, b: bool(a) or bool(b),
    }
    for key, fn in table.items():
        setattr(Column, f"__{key}__", lambda self, other, fn=fn: _binary(self, other, fn))
        if key in ("add", "sub", "mul", "truediv", "mod", "pow"):
            setattr(Column, f"__r{key}__", lambda self, other, fn=fn: _binary(other, self, fn))


_install_operators()


def _field(value, key):
    if value is None:
        return None
    if isinstance(value, dict):
        return value.get(key)
    if isinstance(value, (list, tuple)) and isinstance(key, int):
        return value[key] if -len(value) <= key < len(value) else None
    return None


def _lookup(row, name):
    if name in row:
        return row[name]
    head, dot, rest = name.partition(".")
    if dot and head in row:
        value = row[head]
        for part in rest.split("."):
            value = _field(value, part)
        return value
    raise KeyError(name)


def col(name):
    return Column(lambda r: _lookup(r, name), name.rsplit(".", 1)[-1])


def lit(value):
    return Column(lambda r: value, str(value))


def _ref(frame, name):
    key = (id(frame), name)
    return Column(lambda r: r[key] if key in r else r[name], name)


def _agg(name, reduce, source):
    column = col(source) if isinstance(source, str) else source

    def over(rows):
        return reduce([v for v in (column.fn(r) for r in rows) if v is not None])

    return Column(None, f"{name}({column.name})", over, deps=column.deps)


def _sum(source):
    return _agg("sum", lambda v: sum(v) if v else None, source)


def _avg(source):
    return _agg("avg", lambda v: sum(v) / len(v) if v else None, source)


def _min(source):
    return _agg("min", lambda v: min(v) if v else None, source)


def _max(source):
    return _agg("max", lambda v: max(v) if v else None, source)


def _count(source="*"):
    if source == "*":
        return Column(None, "count", len)
    return _agg("count", len, source)


def _unary(fn):
    def build(source):
        column = col(source) if isinstance(source, str) else source
        return Column(lambda r: None if column.fn(r) is None else fn(column.fn(r)), column.name, deps=column.deps)

    return build


def _coalesce(*sources):
    columns = [col(s) if isinstance(s, str) else s for s in sources]

    def evaluate(row):
        for column in columns:
            value = column.fn(row)
            if value is not None:
                return value
        return None

    return Column(evaluate, "coalesce", deps=[d for c in columns for d in c.deps])


class _When(Column):
    def __init__(self, condition, value):
        self.branches = [(condition, _lit(value))]
        self.fallback = _lit(None)
        super().__init__(self._evaluate, "when", deps=condition.deps + _lit(value).deps)

    def _evaluate(self, row):
        for test, result in self.branches:
            if test.fn(row):
                return result.fn(row)
        return self.fallback.fn(row)

    def when(self, condition, value):
        self.branches.append((condition, _lit(value)))
        self.deps = self.deps + condition.deps + _lit(value).deps
        return self

    def otherwise(self, value):
        self.fallback = _lit(value)
        self.deps = self.deps + self.fallback.deps
        return self


def _when(condition, value):
    return _When(condition, value)


class WindowSpec:
    def __init__(self, keys=None, order=None, frame=None):
        self.keys = keys or []
        self.order = order or []
        self.frame = frame

    def partitionBy(self, *keys):
        return WindowSpec(self.keys + _flatten(keys), self.order, self.frame)

    def orderBy(self, *items):
        return WindowSpec(self.keys, self.order + _flatten(items), self.frame)

    def rowsBetween(self, start, end):
        return WindowSpec(self.keys, self.order, (start, end))

    rangeBetween = rowsBetween


class Window:
    unboundedPreceding = -(1 << 62)
    unboundedFollowing = 1 << 62
    currentRow = 0

    @staticmethod
    def partitionBy(*keys):
        return WindowSpec().partitionBy(*keys)

    @staticmethod
    def orderBy(*items):
        return WindowSpec().orderBy(*items)


def _order_columns(items):
    out = []
    for item in items:
        column, descending = item if isinstance(item, tuple) else (item, False)
        out.append((col(column) if isinstance(column, str) else column, descending))
    return out


def _window_values(function, window, rows):
    keys = [col(k) if isinstance(k, str) else k for k in window.keys]
    order = _order_columns(window.order)
    parts = {}
    for index, row in enumerate(rows):
        parts.setdefault(tuple(repr(k.fn(row)) for k in keys), []).append(index)
    values = [None] * len(rows)
    for members in parts.values():
        ordered = list(members)
        for column, descending in reversed(order):
            ordered.sort(key=lambda i: _sort_key(column.fn(rows[i])), reverse=descending)
        sort_keys = [tuple(repr(c.fn(rows[i])) for c, _ in order) for i in ordered]
        if function.rank is not None:
            for position, value in enumerate(function.rank(ordered, sort_keys, rows)):
                values[ordered[position]] = value
            continue
        size = len(ordered)
        for position, index in enumerate(ordered):
            if window.frame is not None:
                start = max(0, position + window.frame[0])
                end = min(size - 1, position + window.frame[1])
            elif order:
                start = 0
                end = position
                while end + 1 < size and sort_keys[end + 1] == sort_keys[position]:
                    end += 1
            else:
                start, end = 0, size - 1
            values[index] = function.agg([rows[i] for i in ordered[start : end + 1]])
    return values


def _evaluate(column, rows):
    if not column.deps:
        return [column.fn(r) for r in rows]
    extra = [{} for _ in rows]
    for key, function, window in column.deps:
        for slot, value in zip(extra, _window_values(function, window, rows)):
            slot[key] = value
    return [column.fn({**r, **e}) for r, e in zip(rows, extra)]


def _ranking(name, compute):
    return Column(None, name, rank=compute)


def _row_number():
    return _ranking("row_number", lambda ordered, keys, rows: list(range(1, len(ordered) + 1)))


def _rank(dense):
    def compute(ordered, keys, rows):
        out = []
        current = 0
        for position, key in enumerate(keys):
            if position == 0 or key != keys[position - 1]:
                current = current + 1 if dense else position + 1
            out.append(current)
        return out

    return lambda: _ranking("dense_rank" if dense else "rank", compute)


def _shift(name, sign):
    def build(source, offset=1, default=None):
        column = col(source) if isinstance(source, str) else source

        def compute(ordered, keys, rows):
            out = []
            for position in range(len(ordered)):
                at = position + sign * offset
                out.append(column.fn(rows[ordered[at]]) if 0 <= at < len(ordered) else default)
            return out

        return _ranking(f"{name}({column.name})", compute)

    return build


def _ntile(n):
    def compute(ordered, keys, rows):
        size = len(ordered)
        return [position * n // size + 1 for position in range(size)]

    return _ranking("ntile", compute)


def _source(value):
    return col(value) if isinstance(value, str) else _lit(value)


def _array(*sources):
    columns = [_source(s) for s in _flatten(sources)]
    return Column(lambda r: [c.fn(r) for c in columns], "array", deps=[d for c in columns for d in c.deps])


def _struct(*sources):
    columns = [_source(s) for s in _flatten(sources)]
    return Column(
        lambda r: {c.name: c.fn(r) for c in columns},
        "struct",
        deps=[d for c in columns for d in c.deps],
    )


def _explode(source, outer=False):
    column = _source(source)
    return Column(column.fn, "col", deps=column.deps, explode="outer" if outer else "inner")


def _collect(distinct):
    def build(source):
        def reduce(values):
            if not distinct:
                return list(values)
            out = []
            for value in values:
                if value not in out:
                    out.append(value)
            return out

        return _agg("collect_set" if distinct else "collect_list", reduce, source)

    return build


def _pick(name, last):
    def build(source, ignorenulls=False):
        column = _source(source)

        def over(rows):
            values = [column.fn(r) for r in rows]
            if ignorenulls:
                values = [v for v in values if v is not None]
            if not values:
                return None
            return values[-1] if last else values[0]

        return Column(None, f"{name}({column.name})", over, deps=column.deps)

    return build


def _array_contains(source, value):
    return _binary(_source(source), value, lambda items, item: item in items)


def _element_at(source, index):
    column = _source(source)

    def evaluate(row):
        value = column.fn(row)
        if isinstance(value, dict):
            return value.get(index)
        return _field(value, index - 1 if index > 0 else index)

    return Column(evaluate, "element_at", deps=column.deps)


def _split(source, pattern):
    import re

    return _unary(lambda v: re.split(pattern, v))(source)


def _concat_ws(sep, *sources):
    columns = [_source(s) for s in sources]

    def evaluate(row):
        parts = []
        for column in columns:
            value = column.fn(row)
            if isinstance(value, list):
                parts.extend(str(v) for v in value if v is not None)
            elif value is not None:
                parts.append(str(value))
        return sep.join(parts)

    return Column(evaluate, "concat_ws", deps=[d for c in columns for d in c.deps])


def _concat(*sources):
    columns = [_source(s) for s in sources]

    def evaluate(row):
        values = [c.fn(row) for c in columns]
        if any(v is None for v in values):
            return None
        if all(isinstance(v, list) for v in values):
            return [x for v in values for x in v]
        return "".join(str(v) for v in values)

    return Column(evaluate, "concat", deps=[d for c in columns for d in c.deps])


def _percent_rank():
    def compute(ordered, keys, rows):
        size = len(ordered)
        ranks = _rank(False)().rank(ordered, keys, rows)
        return [0.0 if size == 1 else (r - 1) / (size - 1) for r in ranks]

    return _ranking("percent_rank", compute)


def _type(name):
    class DataType:
        def __init__(self, *args, **kwargs):
            self.args = args

        def simpleString(self):
            return name

    return DataType


sql_types = types.ModuleType("pyspark.sql.types")
for _kind in ("String", "Integer", "Long", "Short", "Double", "Float", "Boolean", "Date", "Timestamp", "Binary"):
    setattr(sql_types, f"{_kind}Type", _type(_kind.lower()))
for _kind in ("Array", "Map", "Struct", "Decimal"):
    setattr(sql_types, f"{_kind}Type", _type("any"))
sql_types.StructField = _type("any")


def _udf(fn=None, returnType=None):
    if not callable(fn):
        return lambda f: _udf(f)

    def build(*sources):
        columns = [_source(s) for s in sources]
        return Column(
            lambda r: fn(*[c.fn(r) for c in columns]),
            getattr(fn, "__name__", "udf"),
            deps=[d for c in columns for d in c.deps],
        )

    return build


functions = types.ModuleType("functions")
for _name, _value in {
    "col": col,
    "lit": lit,
    "sum": _sum,
    "avg": _avg,
    "mean": _avg,
    "min": _min,
    "max": _max,
    "count": _count,
    "upper": _unary(str.upper),
    "lower": _unary(str.lower),
    "trim": _unary(str.strip),
    "length": _unary(len),
    "abs": _unary(abs),
    "coalesce": _coalesce,
    "when": _when,
    "row_number": _row_number,
    "rank": _rank(False),
    "dense_rank": _rank(True),
    "lag": _shift("lag", -1),
    "lead": _shift("lead", 1),
    "ntile": _ntile,
    "first": _pick("first", False),
    "last": _pick("last", True),
    "array": _array,
    "struct": _struct,
    "explode": _explode,
    "explode_outer": lambda source: _explode(source, True),
    "collect_list": _collect(False),
    "collect_set": _collect(True),
    "size": _unary(len),
    "array_contains": _array_contains,
    "element_at": _element_at,
    "split": _split,
    "concat_ws": _concat_ws,
    "concat": _concat,
    "percent_rank": _percent_rank,
    "countDistinct": lambda s: _agg("count", lambda v: len(set(map(repr, v))), s),
    "udf": _udf,
    "sort_array": _unary(lambda v: sorted(v, key=_sort_key)),
    "array_distinct": _unary(lambda v: [x for i, x in enumerate(v) if x not in v[:i]]),
}.items():
    setattr(functions, _name, _value)


def _normalize(value):
    if value is None:
        return None
    if isinstance(value, float) and value != value:
        return None
    if hasattr(value, "item") and not isinstance(value, (str, bytes)):
        try:
            return _normalize(value.item())
        except Exception:
            return value
    return value


class GroupedData:
    def __init__(self, frame, keys):
        self.frame = frame
        self.keys = keys

    def agg(self, *aggs):
        if len(aggs) == 1 and isinstance(aggs[0], dict):
            reducers = {"sum": _sum, "avg": _avg, "mean": _avg, "min": _min, "max": _max, "count": _count}
            aggs = tuple(reducers[kind](name) for name, kind in aggs[0].items())
        groups = {}
        for row in self.frame.rows:
            groups.setdefault(tuple(row[k] for k in self.keys), []).append(row)
        rows = []
        for key, members in groups.items():
            out = dict(zip(self.keys, key))
            for aggregate in aggs:
                out[aggregate.name] = aggregate.agg(members)
            rows.append(out)
        return Frame(self.keys + [a.name for a in aggs], rows)

    def count(self):
        return self.agg(_count().alias("count"))

    def sum(self, *names):
        return self.agg(*[_sum(n) for n in names])

    def avg(self, *names):
        return self.agg(*[_avg(n) for n in names])

    def min(self, *names):
        return self.agg(*[_min(n) for n in names])

    def max(self, *names):
        return self.agg(*[_max(n) for n in names])


def _sort_key(value):
    return (value is None, value if value is not None else 0)


def _flatten(items):
    flat = []
    for item in items:
        if isinstance(item, (list, tuple)) and item and not isinstance(item[0], Column):
            flat.extend(item)
        else:
            flat.append(item)
    return flat


def _unique_names(taken, names):
    mapping = {}
    for name in names:
        unique = name
        while unique in taken:
            unique = f"{unique}_right"
        taken.add(unique)
        mapping[name] = unique
    return mapping


def _explode_rows(rows, name, outer):
    out = []
    for row in rows:
        value = row[name]
        items = list(value.values()) if isinstance(value, dict) else value
        if not items:
            if outer:
                out.append({**row, name: None})
            continue
        out.extend({**row, name: item} for item in items)
    return out


class Frame:
    def __init__(self, columns, rows):
        self.columns = list(columns)
        self.rows = rows

    def __getitem__(self, key):
        if isinstance(key, str):
            if key not in self.columns:
                raise KeyError(f"column {key} not in {self.columns}")
            return _ref(self, key)
        if isinstance(key, (list, tuple)):
            return self.select(*key)
        if isinstance(key, Column):
            return self.filter(key)
        raise TypeError("unsupported index")

    def __getattr__(self, name):
        if name.startswith("_") or name not in self.__dict__.get("columns", []):
            raise AttributeError(name)
        return _ref(self, name)

    def __len__(self):
        return len(self.rows)

    def __iter__(self):
        return iter(self.rows)

    def count(self):
        return len(self.rows)

    def collect(self):
        return [dict(r) for r in self.rows]

    def toPandas(self):
        import pandas

        return pandas.DataFrame(self.rows, columns=self.columns)

    to_pandas = toPandas

    def show(self, n=20):
        print(" | ".join(self.columns))
        for row in self.rows[:n]:
            print(" | ".join(str(row[c]) for c in self.columns))

    def select(self, *items):
        columns = []
        for item in _flatten(items):
            if isinstance(item, str):
                if item == "*":
                    columns.extend((c, col(c)) for c in self.columns)
                    continue
                if item not in self.columns and item.split(".")[0] not in self.columns:
                    raise KeyError(f"column {item} not in {self.columns}")
                column = col(item)
                columns.append((column.name, column))
            else:
                columns.append((item.name, item))
        names = [n for n, _ in columns]
        values = [_evaluate(c, self.rows) for _, c in columns]
        rows = [dict(zip(names, cells)) for cells in zip(*values)]
        for name, column in columns:
            if column.explode:
                rows = _explode_rows(rows, name, column.explode == "outer")
        return Frame(names, rows)

    def filter(self, condition):
        if isinstance(condition, Column):
            keep = _evaluate(condition, self.rows)
            return Frame(self.columns, [r for r, k in zip(self.rows, keep) if k])
        return Frame(self.columns, [r for r in self.rows if condition(r)])

    where = filter

    def withColumn(self, name, value):
        column = _lit(value)
        columns = self.columns if name in self.columns else self.columns + [name]
        rows = [{**r, name: v} for r, v in zip(self.rows, _evaluate(column, self.rows))]
        if column.explode:
            rows = _explode_rows(rows, name, column.explode == "outer")
        return Frame(columns, rows)

    def withColumns(self, mapping):
        frame = self
        for name, value in mapping.items():
            frame = frame.withColumn(name, value)
        return frame

    def withColumnRenamed(self, old, new):
        columns = [new if c == old else c for c in self.columns]
        return Frame(columns, [{(new if k == old else k): v for k, v in r.items()} for r in self.rows])

    def drop(self, *names):
        keep = [c for c in self.columns if c not in names]
        return Frame(keep, [{c: r[c] for c in keep} for r in self.rows])

    def dropDuplicates(self, subset=None):
        names = subset or self.columns
        seen = set()
        rows = []
        for row in self.rows:
            key = tuple(repr(row[c]) for c in names)
            if key not in seen:
                seen.add(key)
                rows.append(row)
        return Frame(self.columns, rows)

    def distinct(self):
        return self.dropDuplicates()

    def limit(self, n):
        return Frame(self.columns, self.rows[:n])

    def orderBy(self, *items, ascending=True):
        rows = list(self.rows)
        for item in reversed(_flatten(items)):
            column, descending = item if isinstance(item, tuple) else (item, not ascending)
            column = col(column) if isinstance(column, str) else column
            rows.sort(key=lambda r: _sort_key(column.fn(r)), reverse=descending)
        return Frame(self.columns, rows)

    sort = orderBy

    def groupBy(self, *keys):
        flat = []
        for key in keys:
            flat.extend(key if isinstance(key, (list, tuple)) else [key])
        return GroupedData(self, [k if isinstance(k, str) else k.name for k in flat])

    groupby = groupBy

    def union(self, other):
        if len(other.columns) != len(self.columns):
            raise ValueError("union needs the same number of columns")
        rows = self.rows + [dict(zip(self.columns, (r[c] for c in other.columns))) for r in other.rows]
        return Frame(self.columns, rows)

    unionByName = union

    def join(self, other, on=None, how="inner"):
        how = {"outer": "full", "full_outer": "full", "left_outer": "left", "right_outer": "right"}.get(how, how)
        if isinstance(on, str):
            on = [on]
        if on is None or isinstance(on, Column):
            return self._join_condition(other, on, how)
        extra = [c for c in other.columns if c not in on]
        names = _unique_names(set(self.columns), extra)
        index = {}
        for row in other.rows:
            index.setdefault(tuple(row[k] for k in on), []).append(row)
        if how in ("left_semi", "semi"):
            return Frame(self.columns, [r for r in self.rows if tuple(r[k] for k in on) in index])
        if how in ("left_anti", "anti"):
            return Frame(self.columns, [r for r in self.rows if tuple(r[k] for k in on) not in index])
        rows = []
        matched = set()
        for left in self.rows:
            key = tuple(left[k] for k in on)
            hits = [] if None in key else index.get(key, [])
            for right in hits:
                matched.add(id(right))
                rows.append({**left, **{names[c]: right[c] for c in extra}})
            if not hits and how in ("left", "full"):
                rows.append({**left, **{names[c]: None for c in extra}})
        if how in ("right", "full"):
            for right in other.rows:
                if id(right) in matched:
                    continue
                row = {c: None for c in self.columns}
                row.update({k: right[k] for k in on})
                row.update({names[c]: right[c] for c in extra})
                rows.append(row)
        return Frame(self.columns + [names[c] for c in extra], rows)

    def _join_condition(self, other, condition, how):
        names = _unique_names(set(self.columns), other.columns)
        rows = []
        matched = set()
        for left in self.rows:
            hit = False
            for right in other.rows:
                context = {**right, **left}
                context.update({(id(self), k): v for k, v in left.items()})
                context.update({(id(other), k): v for k, v in right.items()})
                if condition is None or condition.fn(context):
                    hit = True
                    matched.add(id(right))
                    rows.append({**left, **{names[c]: right[c] for c in other.columns}})
            if not hit and how in ("left", "full"):
                rows.append({**left, **{names[c]: None for c in other.columns}})
        if how in ("right", "full"):
            for right in other.rows:
                if id(right) not in matched:
                    rows.append({**{c: None for c in self.columns}, **{names[c]: right[c] for c in other.columns}})
        return Frame(self.columns + [names[c] for c in other.columns], rows)

    def crossJoin(self, other):
        return self._join_condition(other, None, "inner")


spark_dataframe = ()


def frame_from(value):
    if isinstance(value, (Frame, spark_dataframe)):
        return value
    if hasattr(value, "to_dict") and hasattr(value, "columns"):
        columns = [str(c) for c in value.columns]
        return Frame(columns, [{str(k): _normalize(v) for k, v in r.items()} for r in value.to_dict("records")])
    if isinstance(value, (list, tuple)):
        if not all(isinstance(r, dict) for r in value):
            raise TypeError("a list output must contain dicts")
        columns = []
        for row in value:
            columns.extend(k for k in row if k not in columns)
        return Frame(columns, [{c: _normalize(r.get(c)) for c in columns} for r in value])
    raise TypeError(f"cannot write {type(value).__name__} as a dataset, expected a dataframe or list of dicts")


def _coerce(text, kind):
    if text == "":
        return None
    if kind in ("BYTE", "SHORT", "INTEGER", "LONG"):
        try:
            return int(text)
        except ValueError:
            return int(float(text))
    if kind in ("FLOAT", "DOUBLE", "DECIMAL"):
        return float(text)
    if kind == "BOOLEAN":
        return text.strip().lower() in ("true", "1", "t", "yes")
    if kind in ("ARRAY", "STRUCT", "MAP"):
        try:
            return json.loads(text)
        except ValueError:
            return text
    return text


def _kind_of(values):
    present = [v for v in values if v is not None]
    if not present:
        return "STRING"
    if all(isinstance(v, bool) for v in present):
        return "BOOLEAN"
    if all(isinstance(v, int) and not isinstance(v, bool) for v in present):
        return "LONG"
    if all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in present):
        return "DOUBLE"
    if all(isinstance(v, datetime.datetime) for v in present):
        return "TIMESTAMP"
    if all(isinstance(v, datetime.date) for v in present):
        return "DATE"
    if all(isinstance(v, (list, tuple)) for v in present):
        return "ARRAY"
    if all(isinstance(v, dict) for v in present):
        return "STRUCT"
    return "STRING"


def _text(value):
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (datetime.date, datetime.datetime)):
        return value.isoformat()
    if isinstance(value, (dict, list, tuple)):
        return json.dumps(value, default=str)
    return str(value)


class Input:
    def __init__(self, path=None):
        self.path = path


class Output:
    def __init__(self, path=None):
        self.path = path


class TransformInput:
    def __init__(self, path, frame):
        self.path = path
        self._frame = frame

    def dataframe(self, mode="added"):
        if mode not in ("added", "current"):
            raise ValueError(f"input mode {mode} is not supported")
        return self._frame

    def pandas(self):
        return self._frame.toPandas()

    to_pandas = pandas


class TransformOutput:
    def __init__(self, path):
        self.path = path
        self.written = None
        self.mode = None

    def set_mode(self, mode):
        if mode not in ("modify", "replace"):
            raise ValueError(f"output mode {mode} is not supported")
        self.mode = mode

    def write_dataframe(self, value):
        self.written = frame_from(value)

    def write_pandas(self, value):
        self.written = frame_from(value)


class Transform:
    def __init__(self, compute, inputs, outputs, shape):
        self.compute = compute
        self.inputs = inputs
        self.outputs = outputs
        self.shape = shape
        self.__name__ = compute.__name__
        self.incremental = getattr(compute, "_fossantir_incremental", False)
        self.mode = None

    def __call__(self, *args, **kwargs):
        return self.compute(*args, **kwargs)

    def run(self, frames, target):
        if self.shape == "transform":
            wrapped = {n: TransformInput(i.path, frames[i.path]) for n, i in self.inputs.items()}
            sinks = {n: TransformOutput(o.path) for n, o in self.outputs.items()}
            self.compute(**wrapped, **sinks)
            sink = next(s for s in sinks.values() if s.path == target)
            self.mode = sink.mode
            if sink.written is None:
                raise RuntimeError(f"transform {self.__name__} never wrote to {target}")
            return sink.written
        arguments = [frames[i.path] for i in self.inputs.values()]
        if self.shape == "pandas":
            arguments = [a.toPandas() for a in arguments]
        result = self.compute(*arguments)
        if result is None:
            raise RuntimeError(f"transform {self.__name__} returned no dataframe")
        return frame_from(result)


REGISTRY = []


def _register(shape, outputs, inputs):
    def wrap(fn):
        item = Transform(fn, inputs, outputs, shape)
        REGISTRY.append(item)
        return item

    return wrap


def transform(**kwargs):
    inputs = {k: v for k, v in kwargs.items() if isinstance(v, Input)}
    outputs = {k: v for k, v in kwargs.items() if isinstance(v, Output)}
    return _register("transform", outputs, inputs)


def transform_df(output, **inputs):
    return _register("df", {"output": output}, inputs)


def transform_pandas(output, **inputs):
    return _register("pandas", {"output": output}, inputs)


def configure(*args, **kwargs):
    return lambda fn: fn


def incremental(*args, **kwargs):
    def mark(item):
        if isinstance(item, Transform):
            item.incremental = True
        else:
            item._fossantir_incremental = True
        return item

    if len(args) == 1 and callable(args[0]) and not kwargs:
        return mark(args[0])
    return mark


def _install_pyspark():
    try:
        import pyspark
    except ImportError:
        pyspark = None
    if pyspark is not None:
        return
    root = types.ModuleType("pyspark")
    sql = types.ModuleType("pyspark.sql")
    sql.functions = functions
    sql.DataFrame = Frame
    sql.Column = Column
    sql.Window = Window
    window = types.ModuleType("pyspark.sql.window")
    window.Window = Window
    window.WindowSpec = WindowSpec
    sql.window = window
    sql.types = sql_types
    root.sql = sql
    functions.__name__ = "pyspark.sql.functions"
    sys.modules.update(
        {
            "pyspark": root,
            "pyspark.sql": sql,
            "pyspark.sql.functions": functions,
            "pyspark.sql.window": window,
            "pyspark.sql.types": sql_types,
        }
    )


_install_pyspark()


def _limits():
    try:
        import resource
    except ImportError:
        return
    memory = int(os.environ.get("FOSSANTIR_TRANSFORM_MEMORY_MB", "1024")) * 1024 * 1024
    cpu = int(os.environ.get("FOSSANTIR_TRANSFORM_CPU_S", "60"))
    for name, value in (
        ("RLIMIT_AS", memory),
        ("RLIMIT_CPU", cpu),
        ("RLIMIT_FSIZE", 512 * 1024 * 1024),
        ("RLIMIT_NOFILE", 256),
    ):
        try:
            resource.setrlimit(getattr(resource, name), (value, value))
        except (ValueError, OSError, AttributeError):
            continue


def _load(config):
    root = config["repo"]
    for extra in ("", "src", "transforms-python/src"):
        path = os.path.join(root, extra)
        if os.path.isdir(path) and path not in sys.path:
            sys.path.insert(0, path)
    for index, rel in enumerate(config["files"]):
        spec = importlib.util.spec_from_file_location(f"_fossantir_transform_{index}", os.path.join(root, rel))
        module = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = module
        spec.loader.exec_module(module)


def _select(config):
    targets = set(config["targets"])
    for item in REGISTRY:
        for output in item.outputs.values():
            if output.path in targets:
                return item, output.path
    raise LookupError(f"no transform writes any of {sorted(targets)}")


def _read_input(spec):
    with open(spec["csv"], newline="", encoding="utf-8") as handle:
        reader = csv.reader(handle)
        header = next(reader, [])
        kinds = [spec["types"].get(name, "STRING") for name in header]
        rows = [{n: _coerce(v, k) for n, k, v in zip(header, kinds, row)} for row in reader]
    return Frame(header, rows)


def _main():
    mode = sys.argv[1]
    with open(sys.argv[2], encoding="utf-8") as handle:
        config = json.load(handle)
    _limits()
    _load(config)
    item, target = _select(config)
    if mode == "plan":
        plan = {
            "name": item.__name__,
            "output": target,
            "inputs": [i.path for i in item.inputs.values()],
            "incremental": bool(item.incremental),
        }
        with open(config["planFile"], "w", encoding="utf-8") as handle:
            json.dump(plan, handle)
        return
    frames = {path: _read_input(spec) for path, spec in config["inputs"].items()}
    frame = item.run(frames, target)
    meta = []
    for name in frame.columns:
        values = [r.get(name) for r in frame.rows]
        meta.append({"name": name, "type": _kind_of(values), "nullable": any(v is None for v in values)})
    with open(config["outFile"], "w", newline="", encoding="utf-8") as handle:
        writer = csv.writer(handle, lineterminator="\n")
        writer.writerow(frame.columns)
        for row in frame.rows:
            writer.writerow([_text(row.get(c)) for c in frame.columns])
    with open(config["metaFile"], "w", encoding="utf-8") as handle:
        json.dump({"fields": meta, "mode": item.mode}, handle)
